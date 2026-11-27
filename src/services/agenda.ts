/** События календаря вместе с клиентом, услугой и отметкой «Отправлено». */
import { eventKey, parseEventKey, slotHash } from '../domain/events';
import { newId } from '../domain/id';
import { reconcile } from '../domain/reconcile';
import type { Appointment, CalendarEvent, Client, Service } from '../domain/types';
import { addDays } from '../domain/dates';
import type { Store } from '../data/store';
import type { CalendarGateway } from './ports';

export interface AgendaItem {
  key: string;
  event: CalendarEvent;
  appointment: Appointment | null;
  client: Client | null;
  service: Service | null;
  /** Напоминание клиенту отмечено отправленным именно для этого времени визита. */
  sent: boolean;
}

export async function decorate(store: Store, events: CalendarEvent[], calendarId: string): Promise<AgendaItem[]> {
  const [appointments, clients, services, logs] = await Promise.all([
    store.listAppointments(calendarId),
    store.listClients(),
    store.listServices(),
    store.latestLogs(),
  ]);
  const clientById = new Map(clients.map((c) => [c.id, c]));
  const serviceById = new Map(services.map((s) => [s.id, s]));
  // Та же сверка, что и при синхронизации, но без записи в базу.
  const { links } = reconcile({
    appointments,
    events,
    clientIds: new Set(clientById.keys()),
    serviceIds: new Set(serviceById.keys()),
    newId,
  });
  const known = new Set(appointments.map((a) => a.uid));

  return events
    .map((event) => {
      const key = eventKey(event);
      const linked = links.get(key);
      const appointment = linked && known.has(linked.uid) ? linked : null;
      const sentLog = appointment
        ? logs.find((l) => l.appointmentUid === appointment.uid && l.type === 'client_reminder')
        : undefined;
      return {
        key,
        event,
        appointment,
        client: appointment ? clientById.get(appointment.clientId) ?? null : null,
        service: appointment ? serviceById.get(appointment.serviceId) ?? null : null,
        sent: sentLog?.status === 'sent' && sentLog.slotHash === slotHash(event.start),
      };
    })
    .sort((a, b) => a.event.start.getTime() - b.event.start.getTime());
}

export class AgendaService {
  constructor(
    private readonly store: Store,
    private readonly calendar: CalendarGateway,
  ) {}

  async list(from: Date, to: Date): Promise<AgendaItem[]> {
    const { calendarId } = await this.store.getSettings();
    if (!calendarId || (await this.calendar.getPermission()) !== 'granted') return [];
    const events = await this.calendar.getEvents(calendarId, from, to);
    return decorate(this.store, events.filter((e) => !e.cancelled), calendarId);
  }

  /** Свежее состояние события по ключу из уведомления или навигации. */
  async find(key: string): Promise<AgendaItem | null> {
    const { calendarId } = await this.store.getSettings();
    if (!calendarId || (await this.calendar.getPermission()) !== 'granted') return null;
    const { eventId, occurrenceStart } = parseEventKey(key);
    let event: CalendarEvent | null = null;
    if (occurrenceStart) {
      const events = await this.calendar.getEvents(calendarId, addDays(occurrenceStart, -1), addDays(occurrenceStart, 2));
      event = events.find((e) => eventKey(e) === key) ?? null;
    } else {
      event = await this.calendar.getEvent(eventId);
    }
    if (!event || event.cancelled || event.calendarId !== calendarId) return null;
    const [item] = await decorate(this.store, [event], calendarId);
    return item ?? null;
  }
}
