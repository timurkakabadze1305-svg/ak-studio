/** Свободные и занятые слоты дня. */
import { addMinutes, atMinutes, parseTime } from './dates';
import { eventKey } from './events';
import type { CalendarEvent } from './types';

export interface Slot {
  start: Date;
  /** Пересекается с другими событиями при заданной длительности. */
  busy: boolean;
  past: boolean;
}

/** События, пересекающиеся с интервалом [start, end). События «весь день» время не занимают. */
export function findConflicts(
  start: Date,
  end: Date,
  events: CalendarEvent[],
  excludeKey?: string,
): CalendarEvent[] {
  return events.filter(
    (event) =>
      !event.allDay &&
      !event.cancelled &&
      eventKey(event) !== excludeKey &&
      event.start.getTime() < end.getTime() &&
      event.end.getTime() > start.getTime(),
  );
}

export function buildSlots(input: {
  day: Date;
  durationMin: number;
  stepMin: number;
  workStart: string;
  workEnd: string;
  events: CalendarEvent[];
  now: Date;
  excludeKey?: string;
}): Slot[] {
  const from = parseTime(input.workStart) ?? 9 * 60;
  const to = parseTime(input.workEnd) ?? 21 * 60;
  const step = Math.max(5, Math.floor(input.stepMin) || 30);
  const slots: Slot[] = [];
  for (let minute = from; minute < to; minute += step) {
    const start = atMinutes(input.day, minute);
    const end = addMinutes(start, Math.max(1, input.durationMin));
    slots.push({
      start,
      busy: findConflicts(start, end, input.events, input.excludeKey).length > 0,
      past: start.getTime() < input.now.getTime(),
    });
  }
  return slots;
}
