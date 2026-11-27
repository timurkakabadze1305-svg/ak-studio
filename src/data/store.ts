/** Локальное хранилище. Сервер не нужен: все данные остаются на устройстве. */
import { isCurrencyCode } from '../domain/currency';
import { mergeSettings } from '../domain/defaults';
import type { Appointment, ChannelId, Client, ReminderLogEntry, Service, Settings } from '../domain/types';
import type { SqlDriver } from './driver';
import { migrate } from './migrations';

const VALID_CHANNELS = new Set<ChannelId>(['sms', 'whatsapp', 'telegram', 'viber', 'other']);

interface ClientRow {
  id: string; name: string; phone: string; telegram: string; notes: string; created_at: number;
}
interface ServiceRow {
  id: string; name: string; duration_min: number; price: number | null; currency?: string; preparation: string; archived: number;
}
interface AppointmentRow {
  uid: string; event_id: string; occurrence: string; calendar_id: string;
  client_id: string; service_id: string; status: string;
  currency?: string; reminder_channel?: string; reminder_offsets?: string;
}
interface LogRow {
  id: number; appointment_uid: string; type: string; status: string; marked_at: number; slot_hash: string;
}

function parseOffsets(raw?: string): number[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    const nums = parsed.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0);
    return nums.length ? nums : undefined;
  } catch {
    return undefined;
  }
}

const toClient = (r: ClientRow): Client => ({
  id: r.id, name: r.name, phone: r.phone, telegram: r.telegram, notes: r.notes, createdAt: r.created_at,
});
const toService = (r: ServiceRow): Service => ({
  id: r.id, name: r.name, durationMin: r.duration_min, price: r.price,
  ...(isCurrencyCode(r.currency) ? { currency: r.currency } : {}),
  preparation: r.preparation, archived: r.archived === 1,
});
const toAppointment = (r: AppointmentRow): Appointment => {
  const offsets = parseOffsets(r.reminder_offsets);
  return {
    uid: r.uid, eventId: r.event_id, occurrence: r.occurrence, calendarId: r.calendar_id,
    clientId: r.client_id, serviceId: r.service_id, status: r.status === 'cancelled' ? 'cancelled' : 'scheduled',
    ...(isCurrencyCode(r.currency) ? { currency: r.currency } : {}),
    ...(r.reminder_channel && VALID_CHANNELS.has(r.reminder_channel as ChannelId)
      ? { reminderChannel: r.reminder_channel as ChannelId }
      : {}),
    ...(offsets ? { reminderOffsetsMin: offsets } : {}),
  };
};
const toLog = (r: LogRow): ReminderLogEntry => ({
  id: r.id, appointmentUid: r.appointment_uid, type: r.type as ReminderLogEntry['type'],
  status: r.status as ReminderLogEntry['status'], markedAt: r.marked_at, slotHash: r.slot_hash,
});

export class Store {
  private constructor(private readonly db: SqlDriver) {}

  static async open(db: SqlDriver): Promise<Store> {
    await migrate(db);
    return new Store(db);
  }

  /** Массовые изменения (импорт, восстановление) с одним сохранением на диск. */
  batch<T>(work: () => Promise<T>): Promise<T> {
    return this.db.batch ? this.db.batch(work) : work();
  }

  // ── Клиенты ────────────────────────────────────────────────────────────

  async listClients(): Promise<Client[]> {
    const rows = await this.db.all<ClientRow>('SELECT * FROM clients');
    // Сортировка в JS: SQLite не умеет сравнивать кириллицу без учёта регистра.
    return rows.map(toClient).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }

  async getClient(id: string): Promise<Client | null> {
    const rows = await this.db.all<ClientRow>('SELECT * FROM clients WHERE id = ?', [id]);
    return rows[0] ? toClient(rows[0]) : null;
  }

  async saveClient(c: Client): Promise<void> {
    await this.db.run(
      `INSERT INTO clients (id, name, phone, telegram, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, phone = excluded.phone,
         telegram = excluded.telegram, notes = excluded.notes`,
      [c.id, c.name, c.phone, c.telegram, c.notes, c.createdAt],
    );
  }

  /** Клиент с тем же номером или username (для предупреждения о дубликате). */
  async findDuplicateClient(phone: string, telegram: string, exceptId = ''): Promise<Client | null> {
    if (!phone && !telegram) return null;
    const rows = await this.db.all<ClientRow>(
      `SELECT * FROM clients WHERE id <> ? AND
        ((? <> '' AND phone = ?) OR (? <> '' AND lower(telegram) = lower(?))) LIMIT 1`,
      [exceptId, phone, phone, telegram, telegram],
    );
    return rows[0] ? toClient(rows[0]) : null;
  }

  /** Удаляет клиента с его записями в приложении. События в календаре не трогаются. */
  async deleteClient(id: string): Promise<void> {
    await this.db.run(
      'DELETE FROM reminder_log WHERE appointment_uid IN (SELECT uid FROM appointments WHERE client_id = ?)',
      [id],
    );
    await this.db.run('DELETE FROM appointments WHERE client_id = ?', [id]);
    await this.db.run('DELETE FROM clients WHERE id = ?', [id]);
  }

  // ── Услуги ─────────────────────────────────────────────────────────────

  /** Все услуги, включая архивные (они нужны для старых записей). */
  async listServices(): Promise<Service[]> {
    const rows = await this.db.all<ServiceRow>('SELECT * FROM services');
    return rows.map(toService).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }

  async getService(id: string): Promise<Service | null> {
    const rows = await this.db.all<ServiceRow>('SELECT * FROM services WHERE id = ?', [id]);
    return rows[0] ? toService(rows[0]) : null;
  }

  async saveService(s: Service): Promise<void> {
    await this.db.run(
      `INSERT INTO services (id, name, duration_min, price, currency, preparation, archived) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, duration_min = excluded.duration_min,
         price = excluded.price, currency = excluded.currency, preparation = excluded.preparation, archived = excluded.archived`,
      [s.id, s.name, s.durationMin, s.price, s.currency ?? '', s.preparation, s.archived ? 1 : 0],
    );
  }

  /** Услуга с записями архивируется, без записей — удаляется. */
  async deleteService(id: string): Promise<'deleted' | 'archived'> {
    const used = await this.db.all<{ n: number }>(
      'SELECT COUNT(*) AS n FROM appointments WHERE service_id = ?',
      [id],
    );
    if (Number(used[0]?.n ?? 0) > 0) {
      await this.db.run('UPDATE services SET archived = 1 WHERE id = ?', [id]);
      return 'archived';
    }
    await this.db.run('DELETE FROM services WHERE id = ?', [id]);
    return 'deleted';
  }

  // ── Записи ─────────────────────────────────────────────────────────────

  async listAppointments(calendarId: string): Promise<Appointment[]> {
    const rows = await this.db.all<AppointmentRow>('SELECT * FROM appointments WHERE calendar_id = ?', [calendarId]);
    return rows.map(toAppointment);
  }

  async listAllAppointments(): Promise<Appointment[]> {
    const rows = await this.db.all<AppointmentRow>('SELECT * FROM appointments');
    return rows.map(toAppointment);
  }

  async listClientAppointments(clientId: string): Promise<Appointment[]> {
    const rows = await this.db.all<AppointmentRow>('SELECT * FROM appointments WHERE client_id = ?', [clientId]);
    return rows.map(toAppointment);
  }

  async getAppointment(uid: string): Promise<Appointment | null> {
    const rows = await this.db.all<AppointmentRow>('SELECT * FROM appointments WHERE uid = ?', [uid]);
    return rows[0] ? toAppointment(rows[0]) : null;
  }

  async saveAppointment(a: Appointment): Promise<void> {
    const offsets = a.reminderOffsetsMin?.length ? JSON.stringify(a.reminderOffsetsMin) : '';
    await this.db.run(
      `INSERT INTO appointments (uid, event_id, occurrence, calendar_id, client_id, service_id, status, currency, reminder_channel, reminder_offsets)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET event_id = excluded.event_id, occurrence = excluded.occurrence,
         calendar_id = excluded.calendar_id, client_id = excluded.client_id,
         service_id = excluded.service_id, status = excluded.status,
         currency = excluded.currency, reminder_channel = excluded.reminder_channel,
         reminder_offsets = excluded.reminder_offsets`,
      [
        a.uid, a.eventId, a.occurrence, a.calendarId, a.clientId, a.serviceId, a.status,
        a.currency ?? '', a.reminderChannel ?? '', offsets,
      ],
    );
  }

  /** Полностью удаляет запись и её журнал напоминаний из базы приложения. */
  async deleteAppointment(uid: string): Promise<void> {
    await this.db.run('DELETE FROM reminder_log WHERE appointment_uid = ?', [uid]);
    await this.db.run('DELETE FROM appointments WHERE uid = ?', [uid]);
  }

  async deleteAppointments(uids: string[]): Promise<void> {
    for (const uid of uids) {
      await this.deleteAppointment(uid);
    }
  }

  // ── Журнал напоминаний ────────────────────────────────────────────────

  async addLog(entry: Omit<ReminderLogEntry, 'id'>): Promise<void> {
    await this.db.run(
      `INSERT INTO reminder_log (appointment_uid, type, status, marked_at, slot_hash) VALUES (?, ?, ?, ?, ?)`,
      [entry.appointmentUid, entry.type, entry.status, entry.markedAt, entry.slotHash],
    );
  }

  async listLog(appointmentUid: string): Promise<ReminderLogEntry[]> {
    const rows = await this.db.all<LogRow>(
      'SELECT * FROM reminder_log WHERE appointment_uid = ? ORDER BY id',
      [appointmentUid],
    );
    return rows.map(toLog);
  }

  async listAllLog(): Promise<ReminderLogEntry[]> {
    const rows = await this.db.all<LogRow>('SELECT * FROM reminder_log ORDER BY id');
    return rows.map(toLog);
  }

  /** Последняя отметка по каждой паре «запись + тип». */
  async latestLogs(): Promise<ReminderLogEntry[]> {
    const rows = await this.db.all<LogRow>(
      'SELECT * FROM reminder_log WHERE id IN (SELECT MAX(id) FROM reminder_log GROUP BY appointment_uid, type)',
    );
    return rows.map(toLog);
  }

  // ── Настройки ─────────────────────────────────────────────────────────

  async getSettings(): Promise<Settings> {
    const rows = await this.db.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['app']);
    let saved: Partial<Settings> | null = null;
    if (rows[0]) {
      try {
        saved = JSON.parse(rows[0].value) as Partial<Settings>;
      } catch {
        saved = null; // Повреждённые настройки заменяются значениями по умолчанию.
      }
    }
    return mergeSettings(saved);
  }

  async saveSettings(settings: Settings): Promise<void> {
    await this.db.run(
      `INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [JSON.stringify(settings)],
    );
  }
}
