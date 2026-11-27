/** Сверка записей приложения с событиями календаря: перенос, отмена, смена ID, копии и повторы. */
import { appointmentKey, eventKey, occurrenceOf } from './events';
import { parseMetadata, type EventMetadata } from './metadata';
import type { Appointment, CalendarEvent } from './types';

export interface ReconcileResult {
  /** Новые записи: событие с меткой, о котором приложение ещё не знает. */
  creates: Appointment[];
  /** Изменившиеся записи. */
  updates: Appointment[];
  /** Записи, событий которых нет в полученном списке (нужна дополнительная проверка). */
  missing: Appointment[];
  /** Ключ события → запись. */
  links: Map<string, Appointment>;
}

export function reconcile(input: {
  appointments: Appointment[];
  events: CalendarEvent[];
  clientIds: Set<string>;
  serviceIds: Set<string>;
  newId: () => string;
}): ReconcileResult {
  const { appointments, events, clientIds, serviceIds, newId } = input;
  const meta = new Map<CalendarEvent, EventMetadata | null>(events.map((e) => [e, parseMetadata(e.notes)]));
  const byKey = new Map(events.map((e) => [eventKey(e), e]));
  const claimed = new Set<CalendarEvent>();
  const matches = new Map<Appointment, CalendarEvent>();

  const claim = (appointment: Appointment, event: CalendarEvent) => {
    matches.set(appointment, event);
    claimed.add(event);
  };

  // 1. Тот же ключ события, и метка не противоречит записи.
  for (const appointment of appointments) {
    const event = byKey.get(appointmentKey(appointment));
    if (!event || claimed.has(event)) continue;
    const uid = meta.get(event)?.uid;
    if (!uid || uid === appointment.uid) claim(appointment, event);
  }
  // 2. По ID записи из метки (сменился ID события или повтор перенесён).
  // Копия события уже может иметь собственную запись — такое событие по чужой метке не забираем.
  const ownedKeys = new Set(appointments.map(appointmentKey));
  // Указатель по ID записи: после импорта и записей, и событий тысячи — полный перебор тормозил бы сверку.
  const byUid = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    const uid = meta.get(event)?.uid;
    if (!uid) continue;
    const list = byUid.get(uid);
    if (list) list.push(event);
    else byUid.set(uid, [event]);
  }
  for (const appointment of appointments) {
    if (matches.has(appointment)) continue;
    const candidates = (byUid.get(appointment.uid) ?? []).filter((e) => !claimed.has(e) && !ownedKeys.has(eventKey(e)));
    const event = candidates.find((e) => e.id === appointment.eventId) ?? candidates[0];
    if (event) claim(appointment, event);
  }
  // 3. Копии события: метка чужая, но ключ совпадает.
  for (const appointment of appointments) {
    if (matches.has(appointment)) continue;
    const event = byKey.get(appointmentKey(appointment));
    if (event && !claimed.has(event)) claim(appointment, event);
  }

  const result: ReconcileResult = { creates: [], updates: [], missing: [], links: new Map() };
  const usedUids = new Set(appointments.map((a) => a.uid));

  for (const appointment of appointments) {
    const event = matches.get(appointment);
    if (!event) {
      result.missing.push(appointment);
      continue;
    }
    const tag = meta.get(event);
    // Метку применяем, только если она относится именно к этой записи (синхронизация с другого устройства).
    const own = tag && tag.uid === appointment.uid ? tag : null;
    const next: Appointment = {
      ...appointment,
      eventId: event.id,
      occurrence: occurrenceOf(event),
      calendarId: event.calendarId,
      clientId: own && clientIds.has(own.clientId) ? own.clientId : appointment.clientId,
      serviceId: own && serviceIds.has(own.serviceId) ? own.serviceId : appointment.serviceId,
      status: event.cancelled ? 'cancelled' : 'scheduled',
    };
    if (JSON.stringify(next) !== JSON.stringify(appointment)) result.updates.push(next);
    result.links.set(eventKey(event), next);
  }

  for (const event of events) {
    if (claimed.has(event) || event.cancelled) continue;
    const tag = meta.get(event);
    if (!tag || !clientIds.has(tag.clientId)) continue;
    const uid = tag.uid && !usedUids.has(tag.uid) ? tag.uid : newId();
    usedUids.add(uid);
    const created: Appointment = {
      uid,
      eventId: event.id,
      occurrence: occurrenceOf(event),
      calendarId: event.calendarId,
      clientId: tag.clientId,
      serviceId: serviceIds.has(tag.serviceId) ? tag.serviceId : '',
      status: 'scheduled',
    };
    result.creates.push(created);
    result.links.set(eventKey(event), created);
  }
  return result;
}
