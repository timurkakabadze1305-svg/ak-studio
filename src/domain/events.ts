/** Ключи событий и отпечатки слотов. */
import { hashString } from './id';
import type { Appointment, CalendarEvent } from './types';

/** Отпечаток повтора: пустой для обычного события. */
export function occurrenceOf(event: CalendarEvent): string {
  return event.recurring ? event.start.getTime().toString(36) : '';
}

/** Уникальный ключ события (или конкретного повтора) — используется в навигации и уведомлениях. */
export function makeEventKey(eventId: string, occurrence: string): string {
  return occurrence ? `${eventId}@${occurrence}` : eventId;
}

export function eventKey(event: CalendarEvent): string {
  return makeEventKey(event.id, occurrenceOf(event));
}

export function appointmentKey(appointment: Pick<Appointment, 'eventId' | 'occurrence'>): string {
  return makeEventKey(appointment.eventId, appointment.occurrence);
}

export function parseEventKey(key: string): { eventId: string; occurrenceStart: Date | null } {
  const at = key.lastIndexOf('@');
  if (at > 0) {
    const time = parseInt(key.slice(at + 1), 36);
    if (Number.isFinite(time)) return { eventId: key.slice(0, at), occurrenceStart: new Date(time) };
  }
  return { eventId: key, occurrenceStart: null };
}

export function slotHash(start: Date): string {
  return hashString(String(Math.floor(start.getTime() / 60_000)));
}

export function eventTitle(clientName: string, serviceName: string): string {
  return `${clientName.trim()} — ${serviceName.trim()}`;
}
