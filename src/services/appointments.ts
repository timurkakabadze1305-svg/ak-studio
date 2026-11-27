/** Создание и изменение записей. Время живёт только в событии календаря. */
import { addDays, addMinutes, startOfDay } from '../domain/dates';
import { appointmentKey, eventKey, eventTitle, occurrenceOf, slotHash } from '../domain/events';
import { newId } from '../domain/id';
import { withMetadata } from '../domain/metadata';
import { findConflicts } from '../domain/slots';
import type { Appointment, CalendarEvent, ChannelId, Client, CurrencyCode, MessageType, Service } from '../domain/types';
import type { Store } from '../data/store';
import type { AgendaItem, AgendaService } from './agenda';
import { UserError } from './errors';
import type { CalendarGateway } from './ports';

export interface HistoryItem {
  appointment: Appointment;
  /** null — событие удалено из календаря, поэтому даты нет. */
  event: CalendarEvent | null;
  serviceName: string;
}

export const HISTORY_PAST_DAYS = 730;
export const HISTORY_FUTURE_DAYS = 400;

export class AppointmentService {
  constructor(
    private readonly store: Store,
    private readonly calendar: CalendarGateway,
    private readonly agenda: AgendaService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async requireCalendar(): Promise<string> {
    const { calendarId } = await this.store.getSettings();
    if (!calendarId) throw new UserError('Сначала выберите календарь записей в настройках.');
    if ((await this.calendar.getPermission()) !== 'granted') {
      throw new UserError('Нет доступа к календарю. Разрешите его в настройках телефона.');
    }
    const found = (await this.calendar.listCalendars()).find((c) => c.id === calendarId);
    if (!found) throw new UserError('Выбранный календарь не найден. Выберите другой в настройках.');
    if (!found.writable) throw new UserError('Выбранный календарь доступен только для чтения.');
    return calendarId;
  }

  private async requireClient(id: string): Promise<Client> {
    const client = await this.store.getClient(id);
    if (!client) throw new UserError('Выберите клиента.');
    return client;
  }

  private async requireService(id: string): Promise<Service> {
    const service = await this.store.getService(id);
    if (!service) throw new UserError('Выберите услугу.');
    return service;
  }

  private async requireItem(key: string): Promise<AgendaItem> {
    const item = await this.agenda.find(key);
    if (!item) throw new UserError('Запись не найдена в календаре: возможно, её перенесли или отменили.');
    if (item.event.recurring) {
      throw new UserError('Это повторяющееся событие. Измените его в приложении календаря.');
    }
    return item;
  }

  /** Другие события того же календаря, пересекающиеся с интервалом. */
  async conflicts(start: Date, durationMin: number, excludeKey?: string): Promise<CalendarEvent[]> {
    const calendarId = await this.requireCalendar();
    const end = addMinutes(start, durationMin);
    const events = await this.calendar.getEvents(calendarId, addDays(start, -1), addDays(end, 1));
    return findConflicts(start, end, events, excludeKey);
  }

  async create(input: {
    clientId: string;
    serviceId: string;
    start: Date;
    currency?: CurrencyCode;
    reminderChannel?: ChannelId;
    reminderOffsetsMin?: number[];
  }): Promise<string> {
    const calendarId = await this.requireCalendar();
    const client = await this.requireClient(input.clientId);
    const service = await this.requireService(input.serviceId);
    const uid = newId();
    const eventId = await this.calendar.createEvent(calendarId, {
      title: eventTitle(client.name, service.name),
      notes: withMetadata('', { clientId: client.id, serviceId: service.id, uid }),
      start: input.start,
      end: addMinutes(input.start, service.durationMin),
    });
    const offsets = input.reminderOffsetsMin?.length ? input.reminderOffsetsMin : undefined;
    await this.store.saveAppointment({
      uid, eventId, occurrence: '', calendarId,
      clientId: client.id, serviceId: service.id, status: 'scheduled',
      ...(input.currency ? { currency: input.currency } : {}),
      ...(input.reminderChannel ? { reminderChannel: input.reminderChannel } : {}),
      ...(offsets ? { reminderOffsetsMin: offsets } : {}),
    });
    return eventId;
  }

  /** Привязывает к клиенту и услуге событие, созданное прямо в календаре. Время не меняется. */
  async link(
    key: string,
    clientId: string,
    serviceId: string,
    extra?: { currency?: CurrencyCode; reminderChannel?: ChannelId; reminderOffsetsMin?: number[] },
  ): Promise<void> {
    const item = await this.requireItem(key);
    const client = await this.requireClient(clientId);
    const service = await this.requireService(serviceId);
    const uid = item.appointment?.uid ?? newId();
    await this.calendar.updateEvent(item.event.id, {
      title: eventTitle(client.name, service.name),
      notes: withMetadata(item.event.notes, { clientId, serviceId, uid }),
    });
    const offsets = extra?.reminderOffsetsMin?.length ? extra.reminderOffsetsMin : undefined;
    await this.store.saveAppointment({
      uid, eventId: item.event.id, occurrence: occurrenceOf(item.event),
      calendarId: item.event.calendarId, clientId, serviceId, status: 'scheduled',
      ...(extra?.currency ? { currency: extra.currency } : {}),
      ...(extra?.reminderChannel ? { reminderChannel: extra.reminderChannel } : {}),
      ...(offsets ? { reminderOffsetsMin: offsets } : {}),
    });
  }

  /**
   * Меняет клиента, услугу и/или начало. При смене услуги длительность берётся из её карточки,
   * при переносе без смены услуги — сохраняется та, что стоит в календаре.
   */
  async update(
    key: string,
    changes: {
      clientId?: string;
      serviceId?: string;
      start?: Date;
      currency?: CurrencyCode;
      reminderChannel?: ChannelId;
      reminderOffsetsMin?: number[];
    },
  ): Promise<void> {
    const item = await this.requireItem(key);
    const appointment = item.appointment;
    if (!appointment) throw new UserError('Сначала привяжите событие к клиенту.');
    const client = await this.requireClient(changes.clientId ?? appointment.clientId);
    const serviceId = changes.serviceId ?? appointment.serviceId;
    const service = await this.requireService(serviceId);
    const serviceChanged = serviceId !== appointment.serviceId;
    const start = changes.start ?? item.event.start;
    const durationMs = serviceChanged
      ? service.durationMin * 60_000
      : item.event.end.getTime() - item.event.start.getTime();
    await this.calendar.updateEvent(item.event.id, {
      title: eventTitle(client.name, service.name),
      notes: withMetadata(item.event.notes, { clientId: client.id, serviceId, uid: appointment.uid }),
      start,
      end: new Date(start.getTime() + durationMs),
    });
    const nextCurrency = changes.currency !== undefined ? changes.currency : appointment.currency;
    const nextChannel = changes.reminderChannel !== undefined ? changes.reminderChannel : appointment.reminderChannel;
    const nextOffsets =
      changes.reminderOffsetsMin !== undefined
        ? (changes.reminderOffsetsMin.length ? changes.reminderOffsetsMin : undefined)
        : appointment.reminderOffsetsMin;
    await this.store.saveAppointment({
      uid: appointment.uid,
      eventId: appointment.eventId,
      occurrence: appointment.occurrence,
      calendarId: appointment.calendarId,
      clientId: client.id,
      serviceId,
      status: 'scheduled',
      ...(nextCurrency ? { currency: nextCurrency } : {}),
      ...(nextChannel ? { reminderChannel: nextChannel } : {}),
      ...(nextOffsets ? { reminderOffsetsMin: nextOffsets } : {}),
    });
  }

  /** Отмена: событие удаляется из календаря, запись остаётся в истории клиента. */
  async cancel(key: string): Promise<void> {
    const item = await this.requireItem(key);
    await this.calendar.deleteEvent(item.event.id);
    if (item.appointment) await this.store.saveAppointment({ ...item.appointment, status: 'cancelled' });
  }

  /** Полное удаление записи (например, неявка): удаляет событие из календаря и запись из базы. */
  async remove(key: string): Promise<void> {
    const item = await this.requireItem(key);
    await this.calendar.deleteEvent(item.event.id);
    if (item.appointment) await this.store.deleteAppointment(item.appointment.uid);
  }

  /** Очистка прошедших записей (неповторяющиеся события, завершившиеся до текущего момента). */
  async clearPast(): Promise<{ eventsDeleted: number; appointmentsDeleted: number }> {
    const calendarId = await this.requireCalendar();
    const now = this.now();
    const from = addDays(now, -HISTORY_PAST_DAYS);
    const events = (await this.calendar.getEvents(calendarId, from, now)).filter(
      (e) => !e.cancelled && !e.recurring && e.end.getTime() <= now.getTime(),
    );
    const eventIds = new Set(events.map((e) => e.id));
    const eventKeys = new Set(events.map(eventKey));
    for (const e of events) {
      await this.calendar.deleteEvent(e.id);
    }
    const appointments = await this.store.listAppointments(calendarId);
    const toDelete = appointments
      .filter((a) => eventIds.has(a.eventId) || eventKeys.has(appointmentKey(a)))
      .map((a) => a.uid);
    if (toDelete.length) {
      await this.store.batch(() => this.store.deleteAppointments(toDelete));
    }
    return { eventsDeleted: events.length, appointmentsDeleted: toDelete.length };
  }

  /** Очистка всех неповторяющихся записей за выбранный день. */
  async clearDay(day: Date): Promise<{ eventsDeleted: number; appointmentsDeleted: number }> {
    const calendarId = await this.requireCalendar();
    const from = startOfDay(day);
    const to = addDays(from, 1);
    const events = (await this.calendar.getEvents(calendarId, from, to)).filter(
      (e) => !e.cancelled && !e.recurring && e.start.getTime() >= from.getTime() && e.start.getTime() < to.getTime(),
    );
    const eventIds = new Set(events.map((e) => e.id));
    const eventKeys = new Set(events.map(eventKey));
    for (const e of events) {
      await this.calendar.deleteEvent(e.id);
    }
    const appointments = await this.store.listAppointments(calendarId);
    const toDelete = appointments
      .filter((a) => eventIds.has(a.eventId) || eventKeys.has(appointmentKey(a)))
      .map((a) => a.uid);
    if (toDelete.length) {
      await this.store.batch(() => this.store.deleteAppointments(toDelete));
    }
    return { eventsDeleted: events.length, appointmentsDeleted: toDelete.length };
  }

  /** «Отправлено» ставится и снимается только вручную. */
  async mark(key: string, type: MessageType, sent: boolean): Promise<void> {
    const item = await this.agenda.find(key);
    if (!item?.appointment) throw new UserError('Отметить можно только запись, привязанную к клиенту.');
    await this.store.addLog({
      appointmentUid: item.appointment.uid,
      type,
      status: sent ? 'sent' : 'cleared',
      markedAt: this.now().getTime(),
      slotHash: slotHash(item.event.start),
    });
  }

  /** После переименования клиента обновляет названия его предстоящих событий. */
  async renameFutureEvents(clientId: string, oldName: string): Promise<number> {
    const client = await this.requireClient(clientId);
    if (client.name === oldName) return 0;
    let renamed = 0;
    for (const entry of await this.history(clientId)) {
      const { event, appointment } = entry;
      if (!event || event.recurring || appointment.status !== 'scheduled') continue;
      // Названия, исправленные мастером вручную, не трогаем.
      if (event.start <= this.now() || !event.title.startsWith(`${oldName} — `)) continue;
      await this.calendar.updateEvent(event.id, {
        title: `${client.name} — ${event.title.slice(oldName.length + 3)}`,
      });
      renamed += 1;
    }
    return renamed;
  }

  /** История клиента: новые сверху, удалённые из календаря — в конце. */
  async history(clientId: string): Promise<HistoryItem[]> {
    const rows = await this.store.listClientAppointments(clientId);
    if (!rows.length || (await this.calendar.getPermission()) !== 'granted') return [];
    const services = new Map((await this.store.listServices()).map((s) => [s.id, s.name]));
    const available = new Set((await this.calendar.listCalendars()).map((c) => c.id));
    const byKey = new Map<string, CalendarEvent>();
    for (const calendarId of new Set(rows.map((r) => r.calendarId))) {
      if (!available.has(calendarId)) continue;
      const events = await this.calendar.getEvents(
        calendarId,
        addDays(this.now(), -HISTORY_PAST_DAYS),
        addDays(this.now(), HISTORY_FUTURE_DAYS),
      );
      for (const e of events) byKey.set(appointmentKey({ eventId: e.id, occurrence: occurrenceOf(e) }), e);
    }
    const items: HistoryItem[] = [];
    for (const appointment of rows) {
      let event = byKey.get(appointmentKey(appointment)) ?? null;
      if (!event && !appointment.occurrence && appointment.status === 'scheduled') {
        event = await this.calendar.getEvent(appointment.eventId).catch(() => null);
      }
      items.push({ appointment, event, serviceName: services.get(appointment.serviceId) ?? '' });
    }
    return items.sort(
      (a, b) => (b.event?.start.getTime() ?? -Infinity) - (a.event?.start.getTime() ?? -Infinity),
    );
  }
}
