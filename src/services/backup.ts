/**
 * Резервная копия в одном файле JSON. Восстановление только добавляет и дополняет:
 * то, что уже есть в приложении, не удаляется и не перезаписывается.
 */
import { ClientIndex, fillBlanks } from '../domain/clientMatch';
import { isCurrencyCode } from '../domain/currency';
import { addDays } from '../domain/dates';
import { mergeSettings } from '../domain/defaults';
import { eventKey, occurrenceOf } from '../domain/events';
import { parseMetadata, withMetadata } from '../domain/metadata';
import type { Appointment, CalendarEvent, Client, ReminderLogEntry, Service, Settings } from '../domain/types';
import { foldWord } from '../domain/words';
import type { Store } from '../data/store';
import { UserError } from './errors';
import type { CalendarGateway, EventDraft } from './ports';

export const BACKUP_APP = 'zapisi-klientov';
export const BACKUP_FORMAT = 1;
/** Окно событий копии в годах назад и вперёд; читается по годам — iOS не отдаёт большие интервалы разом. */
const YEARS_BACK = 6;
const YEARS_AHEAD = 3;

export interface BackupEvent {
  id: string;
  calendarId: string;
  title: string;
  notes: string;
  start: string;
  end: string;
  allDay: boolean;
  recurring: boolean;
}

export interface BackupFile {
  app: typeof BACKUP_APP;
  format: number;
  createdAt: string;
  clients: Client[];
  services: Service[];
  appointments: Appointment[];
  reminderLog: Omit<ReminderLogEntry, 'id'>[];
  settings: Partial<Settings>;
  events: BackupEvent[];
}

export interface BackupSummary {
  createdAt: Date;
  clients: number;
  appointments: number;
  services: number;
  /** Повреждённые записи, которые будут пропущены. */
  broken: number;
}

export interface RestoreResult {
  clientsAdded: number;
  servicesAdded: number;
  appointmentsAdded: number;
  eventsAdded: number;
  /** Записи, для которых в копии нет события: восстановить дату неоткуда. */
  lost: number;
  settingsRestored: boolean;
}

export function backupFileName(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `zapisi-backup-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `_${pad(date.getHours())}-${pad(date.getMinutes())}.json`
  );
}

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const id = (v: unknown) => (typeof v === 'string' && /^[^\s]{1,200}$/.test(v) ? v : '');
/** ID клиента, услуги и записи попадают в метку события, поэтому их алфавит ограничен. */
const tagId = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(v) ? v : '');
const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function readClient(v: Raw): Client | null {
  const clientId = tagId(v.id);
  const name = text(v.name).trim();
  if (!clientId || !name) return null;
  return {
    id: clientId, name, phone: text(v.phone), telegram: text(v.telegram), notes: text(v.notes),
    createdAt: finite(v.createdAt, 0),
  };
}

function readService(v: Raw): Service | null {
  const serviceId = tagId(v.id);
  const name = text(v.name).trim();
  const duration = Math.round(finite(v.durationMin, 0));
  if (!serviceId || !name || duration <= 0) return null;
  return {
    id: serviceId, name, durationMin: duration, price: typeof v.price === 'number' && Number.isFinite(v.price) ? v.price : null,
    ...(isCurrencyCode(v.currency) ? { currency: v.currency } : {}),
    preparation: text(v.preparation), archived: v.archived === true,
  };
}

const VALID_CHANNELS = new Set(['sms', 'whatsapp', 'telegram', 'viber', 'other']);

function readAppointment(v: Raw): Appointment | null {
  const uid = tagId(v.uid);
  const eventId = id(v.eventId);
  const clientId = tagId(v.clientId);
  if (!uid || !eventId || !clientId) return null;
  const offsets = Array.isArray(v.reminderOffsetsMin)
    ? v.reminderOffsetsMin.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0)
    : [];
  return {
    uid, eventId, clientId, occurrence: text(v.occurrence), calendarId: text(v.calendarId),
    serviceId: tagId(v.serviceId), status: v.status === 'cancelled' ? 'cancelled' : 'scheduled',
    ...(isCurrencyCode(v.currency) ? { currency: v.currency } : {}),
    ...(typeof v.reminderChannel === 'string' && VALID_CHANNELS.has(v.reminderChannel)
      ? { reminderChannel: v.reminderChannel as Appointment['reminderChannel'] }
      : {}),
    ...(offsets.length ? { reminderOffsetsMin: offsets } : {}),
  };
}

function readLog(v: Raw): Omit<ReminderLogEntry, 'id'> | null {
  const appointmentUid = tagId(v.appointmentUid);
  if (!appointmentUid) return null;
  if (v.type !== 'client_reminder' && v.type !== 'message') return null;
  if (v.status !== 'sent' && v.status !== 'cleared') return null;
  return {
    appointmentUid, type: v.type, status: v.status, markedAt: finite(v.markedAt, 0), slotHash: text(v.slotHash),
  };
}

function readEvent(v: Raw): BackupEvent | null {
  const eventId = id(v.id);
  const start = new Date(text(v.start));
  const end = new Date(text(v.end));
  if (!eventId || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  return {
    id: eventId, calendarId: text(v.calendarId), title: text(v.title), notes: text(v.notes),
    start: start.toISOString(), end: end.toISOString(), allDay: v.allDay === true, recurring: v.recurring === true,
  };
}

/** Из настроек копии берутся только поля правильного типа: испорченный файл не должен ломать приложение. */
function readSettings(v: unknown): Partial<Settings> {
  if (!isObject(v)) return {};
  const result: Raw = {};
  const time = (value: unknown) => typeof value === 'string' && /^\d{1,2}:\d{2}$/.test(value);
  if (typeof v.template === 'string' && v.template.trim()) result.template = v.template;
  if (typeof v.countryCode === 'string' && /^\+\d{1,3}$/.test(v.countryCode)) result.countryCode = v.countryCode;
  if (isCurrencyCode(v.currency)) result.currency = v.currency;
  if (typeof v.defaultChannel === 'string' && VALID_CHANNELS.has(v.defaultChannel)) {
    result.defaultChannel = v.defaultChannel;
  }
  if (time(v.workStart)) result.workStart = v.workStart;
  if (time(v.workEnd)) result.workEnd = v.workEnd;
  if ([15, 30, 60].includes(v.slotStepMin as number)) result.slotStepMin = v.slotStepMin;
  if (Array.isArray(v.reminderRules)) {
    result.reminderRules = v.reminderRules.filter(
      (r) =>
        isObject(r) && typeof r.id === 'string' && finite(r.offsetMin, 0) > 0 &&
        (r.kind === 'master' || r.kind === 'client') && typeof r.enabled === 'boolean',
    );
  }
  const q = v.quietHours;
  if (isObject(q) && typeof q.enabled === 'boolean' && time(q.from) && time(q.to)) result.quietHours = q;
  if (isObject(v.channels)) {
    result.channels = Object.fromEntries(Object.entries(v.channels).filter(([, on]) => typeof on === 'boolean'));
  }
  if (isObject(v.importMemory)) result.importMemory = v.importMemory;
  return result as Partial<Settings>;
}

/** Проверяет файл копии. Бросает UserError, если это не копия этого приложения. */
export function parseBackup(content: string): { file: BackupFile; broken: number } {
  let raw: unknown;
  try {
    raw = JSON.parse(content.replace(/^﻿/, ''));
  } catch {
    throw new UserError('Файл повреждён или это не резервная копия (не JSON).');
  }
  if (!isObject(raw) || raw.app !== BACKUP_APP) {
    throw new UserError('Это не резервная копия приложения «Записи клиентов».');
  }
  if (finite(raw.format, 0) > BACKUP_FORMAT) {
    throw new UserError('Копия создана более новой версией приложения. Обновите приложение.');
  }
  if (!Array.isArray(raw.clients)) throw new UserError('Файл копии повреждён: в нём нет списка клиентов.');
  let broken = 0;
  const read = <T>(list: unknown, reader: (v: Raw) => T | null): T[] =>
    (Array.isArray(list) ? list : []).flatMap((item) => {
      const value = isObject(item) ? reader(item) : null;
      if (value === null) broken += 1;
      return value === null ? [] : [value];
    });
  const file: BackupFile = {
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    createdAt: text(raw.createdAt),
    clients: read(raw.clients, readClient),
    services: read(raw.services, readService),
    appointments: read(raw.appointments, readAppointment),
    reminderLog: read(raw.reminderLog, readLog),
    settings: readSettings(raw.settings),
    events: read(raw.events, readEvent),
  };
  return { file, broken };
}

export function summarizeBackup(content: string): BackupSummary {
  const { file, broken } = parseBackup(content);
  return {
    createdAt: new Date(file.createdAt),
    clients: file.clients.length,
    appointments: file.appointments.length,
    services: file.services.length,
    broken,
  };
}

const slotKey = (start: Date | string, title: string) =>
  `${Math.floor(new Date(start).getTime() / 60_000)}|${foldWord(title).trim()}`;

export class BackupService {
  constructor(
    private readonly store: Store,
    private readonly calendar: CalendarGateway,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async readEvents(calendarId: string): Promise<CalendarEvent[]> {
    const now = this.now();
    const found = new Map<string, CalendarEvent>();
    for (let year = -YEARS_BACK; year < YEARS_AHEAD; year += 1) {
      const events = await this.calendar.getEvents(calendarId, addDays(now, year * 365), addDays(now, (year + 1) * 365));
      for (const e of events) if (!e.cancelled) found.set(eventKey(e), e);
    }
    return [...found.values()];
  }

  async export(): Promise<{ name: string; content: string; clients: number; appointments: number }> {
    const [clients, services, appointments, log, settings] = await Promise.all([
      this.store.listClients(),
      this.store.listServices(),
      this.store.listAllAppointments(),
      this.store.listAllLog(),
      this.store.getSettings(),
    ]);
    const events: BackupEvent[] = [];
    if ((await this.calendar.getPermission()) === 'granted') {
      const available = new Set((await this.calendar.listCalendars()).map((c) => c.id));
      const calendarIds = new Set(appointments.map((a) => a.calendarId));
      if (settings.calendarId) calendarIds.add(settings.calendarId);
      const linked = new Set(appointments.map((a) => a.eventId));
      for (const calendarId of calendarIds) {
        if (!available.has(calendarId)) continue;
        for (const e of await this.readEvents(calendarId)) {
          // Из календаря телефона берутся только визиты клиентов: личные события в файл не попадают.
          if (!this.calendar.ownsEvents && !linked.has(e.id)) continue;
          events.push({
            id: e.id, calendarId: e.calendarId, title: e.title, notes: e.notes,
            start: e.start.toISOString(), end: e.end.toISOString(), allDay: e.allDay, recurring: e.recurring,
          });
        }
      }
    }
    const now = this.now();
    const file: BackupFile = {
      app: BACKUP_APP,
      format: BACKUP_FORMAT,
      createdAt: now.toISOString(),
      clients,
      services,
      appointments,
      reminderLog: log.map(({ id: _id, ...entry }) => entry),
      settings,
      events,
    };
    return {
      name: backupFileName(now),
      content: JSON.stringify(file, null, 1),
      clients: clients.length,
      appointments: appointments.length,
    };
  }

  /** Запоминает время сохранения копии (после того как файл действительно сохранён). */
  async markSaved(): Promise<void> {
    await this.store.saveSettings({ ...(await this.store.getSettings()), lastBackupAt: this.now().getTime() });
  }

  async restore(content: string): Promise<RestoreResult> {
    const { file } = parseBackup(content);
    const settings = await this.store.getSettings();
    const calendarId = settings.calendarId;
    if (!calendarId || (await this.calendar.getPermission()) !== 'granted') {
      throw new UserError('Сначала разрешите доступ к календарю и выберите календарь записей.');
    }
    const target = (await this.calendar.listCalendars()).find((c) => c.id === calendarId);
    if (!target?.writable) throw new UserError('Выбранный календарь недоступен для записи. Выберите другой.');

    const result: RestoreResult = {
      clientsAdded: 0, servicesAdded: 0, appointmentsAdded: 0, eventsAdded: 0, lost: 0, settingsRestored: false,
    };

    await this.store.batch(async () => {
      const [clients, services, appointments, log] = await Promise.all([
        this.store.listClients(),
        this.store.listServices(),
        this.store.listAllAppointments(),
        this.store.listAllLog(),
      ]);
      const fresh = clients.length === 0 && appointments.length === 0;

      // Услуги: по ID, иначе по названию.
      const serviceIds = new Map<string, string>();
      const haveServices = new Set(services.map((s) => s.id));
      const serviceByName = new Map(services.map((s) => [foldWord(s.name), s.id]));
      for (const service of file.services) {
        const same = haveServices.has(service.id) ? service.id : serviceByName.get(foldWord(service.name));
        if (same) serviceIds.set(service.id, same);
        else {
          await this.store.saveService(service);
          serviceIds.set(service.id, service.id);
          haveServices.add(service.id);
          result.servicesAdded += 1;
        }
      }

      // Клиенты: по ID, затем по номеру / username / имени.
      const byId = new Map(clients.map((c) => [c.id, c]));
      // Индекс только по тому, что уже было: два тёзки из самой копии остаются двумя клиентами.
      const index = new ClientIndex(clients.map((c) => ({ ...c })));
      const clientIds = new Map<string, string>();
      const claimed = new Set<string>(file.clients.map((c) => c.id).filter((c) => byId.has(c)));
      for (const client of file.clients) {
        let existing = byId.get(client.id) ?? null;
        if (!existing) {
          const found = index.find(client);
          if (found && !claimed.has(found.id)) {
            existing = byId.get(found.id)!;
            claimed.add(found.id);
          }
        }
        if (existing) {
          const next = fillBlanks(existing, client);
          if (next !== existing) await this.store.saveClient(next);
          byId.set(next.id, next);
          clientIds.set(client.id, next.id);
        } else {
          await this.store.saveClient(client);
          byId.set(client.id, client);
          clientIds.set(client.id, client.id);
          result.clientsAdded += 1;
        }
      }

      // События и записи.
      const present = await this.readEvents(calendarId);
      const presentById = new Map(present.map((e) => [e.id, e]));
      const presentByUid = new Map<string, CalendarEvent>();
      const presentBySlot = new Map<string, CalendarEvent>();
      for (const e of present) {
        const uid = parseMetadata(e.notes)?.uid;
        if (uid) presentByUid.set(uid, e);
        presentBySlot.set(slotKey(e.start, e.title), e);
      }
      const backupEvents = new Map(file.events.map((e) => [e.id, e]));
      const haveUids = new Set(appointments.map((a) => a.uid));
      const usedEvents = new Set<string>();
      const restoring: Appointment[] = [];
      const creating: { appointment: Appointment | null; draft: EventDraft }[] = [];

      for (const source of file.appointments) {
        const saved = backupEvents.get(source.eventId);
        if (haveUids.has(source.uid)) {
          if (saved) usedEvents.add(saved.id);
          continue;
        }
        const appointment: Appointment = {
          ...source,
          clientId: clientIds.get(source.clientId) ?? source.clientId,
          serviceId: serviceIds.get(source.serviceId) ?? source.serviceId,
        };
        if (!byId.has(appointment.clientId)) {
          result.lost += 1;
          continue;
        }
        if (saved) usedEvents.add(saved.id);
        if (appointment.status === 'cancelled') {
          restoring.push(appointment);
          continue;
        }
        // ID события с другого устройства мог случайно совпасть, поэтому по ID сверяется и время.
        const sameId = appointment.calendarId === calendarId ? presentById.get(source.eventId) : undefined;
        const found =
          presentByUid.get(appointment.uid) ??
          (saved ? presentBySlot.get(slotKey(saved.start, saved.title)) : undefined) ??
          (sameId && (!saved || slotKey(sameId.start, '') === slotKey(saved.start, '')) ? sameId : undefined);
        if (found) {
          restoring.push({ ...appointment, eventId: found.id, occurrence: occurrenceOf(found), calendarId });
        } else if (saved && !saved.recurring) {
          creating.push({
            appointment,
            draft: {
              title: saved.title,
              notes: withMetadata(saved.notes, {
                clientId: appointment.clientId, serviceId: appointment.serviceId, uid: appointment.uid,
                ...(parseMetadata(saved.notes)?.src ? { src: parseMetadata(saved.notes)!.src } : {}),
              }),
              start: new Date(saved.start),
              end: new Date(saved.end),
            },
          });
        } else result.lost += 1;
      }

      // События без записи в приложении есть только у собственного календаря приложения.
      if (this.calendar.ownsEvents) {
        for (const event of file.events) {
          if (usedEvents.has(event.id) || event.recurring || parseMetadata(event.notes)) continue;
          if (presentBySlot.has(slotKey(event.start, event.title))) continue;
          creating.push({
            appointment: null,
            draft: { title: event.title, notes: event.notes, start: new Date(event.start), end: new Date(event.end) },
          });
        }
      }

      const drafts = creating.map((c) => c.draft);
      let ids: string[] = [];
      if (this.calendar.createEvents) ids = await this.calendar.createEvents(calendarId, drafts);
      for (let i = 0; i < creating.length; i += 1) {
        const eventId = ids[i] ?? (await this.calendar.createEvent(calendarId, drafts[i]!));
        result.eventsAdded += 1;
        const { appointment } = creating[i]!;
        if (appointment) restoring.push({ ...appointment, eventId, occurrence: '', calendarId });
      }
      for (const appointment of restoring) {
        await this.store.saveAppointment(appointment);
        result.appointmentsAdded += 1;
      }

      const known = new Set([...haveUids, ...restoring.map((a) => a.uid)]);
      const logKey = (e: Omit<ReminderLogEntry, 'id'>) => `${e.appointmentUid}|${e.type}|${e.status}|${e.markedAt}`;
      const haveLog = new Set(log.map(logKey));
      for (const entry of file.reminderLog) {
        if (known.has(entry.appointmentUid) && !haveLog.has(logKey(entry))) await this.store.addLog(entry);
      }

      // Настройки берутся из копии только в пустом приложении: иначе они затёрли бы текущие.
      const saved = mergeSettings(file.settings);
      const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];
      const importMemory = {
        personNames: union(settings.importMemory.personNames, saved.importMemory.personNames),
        includedTitles: union(settings.importMemory.includedTitles, saved.importMemory.includedTitles),
        ignoredTitles: union(settings.importMemory.ignoredTitles, saved.importMemory.ignoredTitles),
      };
      await this.store.saveSettings({
        ...(fresh ? saved : settings),
        calendarId,
        onboardingDone: settings.onboardingDone,
        lastBackupAt: settings.lastBackupAt,
        importMemory,
      });
      result.settingsRestored = fresh;
    });
    return result;
  }
}
