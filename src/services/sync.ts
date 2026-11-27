/** Синхронизация с календарём и перепланирование уведомлений. */
import { addDays } from '../domain/dates';
import { HORIZON_DAYS } from '../domain/defaults';
import { eventKey, eventTitle, parseEventKey, appointmentKey } from '../domain/events';
import { newId } from '../domain/id';
import { planReminders, rulesFromOffsets, type ReminderSubject } from '../domain/reminders';
import { reconcile } from '../domain/reconcile';
import type { Appointment, CalendarEvent, Settings } from '../domain/types';
import type { Store } from '../data/store';
import { decorate } from './agenda';
import { HISTORY_PAST_DAYS } from './appointments';
import type { CalendarGateway, NotificationGateway } from './ports';

/** Окно сверки шире горизонта напоминаний, чтобы видеть переносы на дальние даты. */
export const SYNC_PAST_DAYS = 30;
export const SYNC_FUTURE_DAYS = 400;

/** Сколько Android может задерживать неточный будильник: такое уведомление ещё ждёт доставки. */
const OVERDUE_GRACE_MS = 60 * 60 * 1000;

/** С какого числа «пропавших» записей выгоднее сначала прочитать старые события одним запросом. */
const BULK_CHECK_FROM = 20;

export type SyncState = 'ok' | 'no_calendar' | 'no_permission' | 'calendar_missing' | 'calendar_hidden';

export interface SyncResult {
  state: SyncState;
  /** Число запланированных уведомлений. */
  scheduled: number;
  /** Не всё поместилось в системный лимит. */
  truncated: boolean;
}

export class SyncService {
  private running: Promise<SyncResult> | null = null;
  private queued: Promise<SyncResult> | null = null;

  constructor(
    private readonly store: Store,
    private readonly calendar: CalendarGateway,
    private readonly notifications: NotificationGateway,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Запуски не пересекаются (иначе уведомления задвоятся). Вызов во время работы
   * ставит в очередь ровно один повторный проход, который увидит свежие изменения.
   */
  sync(): Promise<SyncResult> {
    if (!this.running) {
      this.running = this.execute().finally(() => {
        this.running = null;
      });
      return this.running;
    }
    if (!this.queued) {
      this.queued = this.running
        .catch(() => undefined)
        .then(() => {
          this.queued = null;
          return this.sync();
        });
    }
    return this.queued;
  }

  private async execute(): Promise<SyncResult> {
    const idle = (state: SyncState): SyncResult => ({ state, scheduled: 0, truncated: false });
    const settings = await this.store.getSettings();
    const calendarId = settings.calendarId;
    if (!calendarId) return idle('no_calendar');
    if ((await this.calendar.getPermission()) !== 'granted') return idle('no_permission');
    // Временно пропавший календарь не должен приводить к массовой «отмене» записей.
    const calendars = await this.calendar.listCalendars();
    const selected = calendars.find((c) => c.id === calendarId);
    if (!selected) return idle('calendar_missing');
    // Android не отдаёт события скрытого календаря — это не повод удалять напоминания.
    if (!selected.visible) return idle('calendar_hidden');

    const now = this.now();
    const from = addDays(now, -SYNC_PAST_DAYS);
    const events = await this.calendar.getEvents(calendarId, from, addDays(now, SYNC_FUTURE_DAYS));
    await this.apply(calendarId, events);
    const plan = await this.replan(settings, calendarId, events, now);
    return { state: 'ok', ...plan };
  }

  private async apply(calendarId: string, events: CalendarEvent[]): Promise<void> {
    const [appointments, clients, services] = await Promise.all([
      this.store.listAppointments(calendarId),
      this.store.listClients(),
      this.store.listServices(),
    ]);
    const result = reconcile({
      appointments,
      events,
      clientIds: new Set(clients.map((c) => c.id)),
      serviceIds: new Set(services.map((s) => s.id)),
      newId,
    });
    await this.store.batch(async () => {
      for (const row of [...result.updates, ...result.creates]) await this.store.saveAppointment(row);
      const missing = result.missing.filter((row) => row.status === 'scheduled');
      const older = missing.length > BULK_CHECK_FROM ? await this.olderEvents(calendarId) : null;
      for (const row of missing) {
        // Прошедшие визиты, найденные одним запросом, по одному не перепроверяются.
        if (older?.has(appointmentKey(row))) continue;
        if (await this.isGone(row)) await this.store.saveAppointment({ ...row, status: 'cancelled' });
      }
    });
  }

  /** Ключи неотменённых событий старше окна сверки: после импорта истории их сотни. */
  private async olderEvents(calendarId: string): Promise<Set<string>> {
    const now = this.now();
    const events = await this.calendar.getEvents(
      calendarId, addDays(now, -HISTORY_PAST_DAYS), addDays(now, -SYNC_PAST_DAYS),
    );
    return new Set(events.filter((e) => !e.cancelled).map(eventKey));
  }

  /** Событие действительно удалено, а не просто лежит за пределами окна сверки. */
  private async isGone(row: Appointment): Promise<boolean> {
    try {
      const { occurrenceStart } = parseEventKey(appointmentKey(row));
      if (occurrenceStart) {
        const now = this.now();
        const inWindow =
          occurrenceStart >= addDays(now, -SYNC_PAST_DAYS) && occurrenceStart <= addDays(now, SYNC_FUTURE_DAYS);
        if (inWindow) return true;
      }
      const event = await this.calendar.getEvent(row.eventId);
      return !event || event.cancelled || event.calendarId !== row.calendarId;
    } catch {
      return false; // Не уверены — не отменяем.
    }
  }

  private async replan(
    settings: Settings,
    calendarId: string,
    events: CalendarEvent[],
    now: Date,
  ): Promise<{ scheduled: number; truncated: boolean }> {
    if ((await this.notifications.getPermission()) !== 'granted') return { scheduled: 0, truncated: false };

    const horizon = addDays(now, HORIZON_DAYS);
    const upcoming = events.filter((e) => !e.cancelled && e.start > now && e.start <= horizon);
    const items = await decorate(this.store, upcoming, calendarId);
    const subjects: ReminderSubject[] = items.map((item) => ({
      eventKey: item.key,
      start: item.event.start,
      allDay: item.event.allDay,
      label: item.client
        ? eventTitle(item.client.name, item.service?.name ?? item.event.title)
        : item.event.title || 'Без названия',
      linked: item.client !== null,
      sent: item.sent,
      ...(item.appointment?.reminderOffsetsMin?.length
        ? { rules: rulesFromOffsets(item.appointment.reminderOffsetsMin) }
        : {}),
    }));
    const plan = planReminders({
      now,
      subjects,
      rules: settings.reminderRules,
      quietHours: settings.quietHours,
      horizonDays: HORIZON_DAYS,
      limit: this.notifications.maxPending,
    });

    const existing = new Map((await this.notifications.getScheduled()).map((n) => [n.id, n]));
    const wanted = new Map(plan.notifications.map((n) => [n.id, n]));
    const waiting = new Set(subjects.map((s) => s.eventKey));
    // Сначала отмена: освобождаем место в системном лимите.
    for (const [id, current] of existing) {
      const next = wanted.get(id);
      if (next?.signature === current.signature) continue;
      const overdue = current.fireAt <= now.getTime() && current.fireAt > now.getTime() - OVERDUE_GRACE_MS;
      // Время уже наступило, визит впереди, а система ещё не показала уведомление — не отнимаем его.
      if (!next && overdue && waiting.has(current.eventKey)) continue;
      await this.notifications.cancel(id);
    }
    let failure: unknown = null;
    for (const notification of plan.notifications) {
      if (existing.get(notification.id)?.signature === notification.signature) continue;
      try {
        await this.notifications.schedule(notification);
      } catch (error) {
        failure = error; // Остальные напоминания всё равно планируем.
      }
    }
    if (failure) throw failure;
    return { scheduled: plan.notifications.length, truncated: plan.truncated };
  }
}
