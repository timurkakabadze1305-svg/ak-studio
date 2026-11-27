/** Системный календарь: CalendarContract на Android, EventKit на iOS (через expo-calendar). */
import * as Calendar from 'expo-calendar/legacy';
import { Platform } from 'react-native';

import type { CalendarEvent, CalendarInfo } from '../domain/types';
import type { CalendarGateway, EventDraft, PermissionState } from '../services/ports';

/** Android отдаёт только события, целиком лежащие в интервале, поэтому запрос расширяется. */
const QUERY_MARGIN_MS = 3 * 24 * 60 * 60 * 1000;

const toState = (status: string): PermissionState =>
  status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';

export function toDomainEvent(raw: Calendar.Event): CalendarEvent | null {
  const start = new Date(raw.startDate);
  if (Number.isNaN(start.getTime())) return null;
  const parsedEnd = new Date(raw.endDate);
  const end = Number.isNaN(parsedEnd.getTime()) ? start : parsedEnd;
  return {
    id: String(raw.id),
    calendarId: String(raw.calendarId),
    title: raw.title ?? '',
    notes: raw.notes ?? '',
    start,
    end,
    allDay: Boolean(raw.allDay),
    recurring: Boolean(raw.recurrenceRule) || Boolean(raw.originalId) || Boolean(raw.isDetached),
    cancelled: raw.status === 'canceled',
  };
}

function isNotFound(error: unknown): boolean {
  return /not be found|not found/i.test(error instanceof Error ? error.message : String(error));
}

async function readRaw(eventId: string): Promise<Calendar.Event | null> {
  try {
    return (await Calendar.getEventAsync(eventId)) ?? null;
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

export const expoCalendar: CalendarGateway = {
  async getPermission() {
    return toState((await Calendar.getCalendarPermissionsAsync()).status);
  },

  async requestPermission() {
    return toState((await Calendar.requestCalendarPermissionsAsync()).status);
  },

  async listCalendars(): Promise<CalendarInfo[]> {
    // Параметр EVENT важен на iOS: без него потребовался бы ещё и доступ к «Напоминаниям».
    const calendars = await Calendar.getCalendarsAsync(Platform.OS === 'ios' ? Calendar.EntityTypes.EVENT : undefined);
    return calendars.map((c) => {
      const account = c.source?.name || c.ownerAccount || '';
      return {
        id: String(c.id),
        title: c.title || c.name || 'Без названия',
        account,
        color: typeof c.color === 'string' && c.color ? c.color : '#5b6abf',
        writable: c.allowsModifications,
        visible: c.isVisible !== false,
        isGoogle: /google|gmail/i.test(`${c.source?.type ?? ''} ${account} ${c.ownerAccount ?? ''}`),
      };
    });
  },

  async getEvents(calendarId, from, to) {
    const raw = await Calendar.getEventsAsync(
      [calendarId],
      new Date(from.getTime() - QUERY_MARGIN_MS),
      new Date(to.getTime() + QUERY_MARGIN_MS),
    );
    return raw
      .map(toDomainEvent)
      .filter((e): e is CalendarEvent => e !== null)
      .filter((e) => e.start < to && (e.end > from || e.start >= from));
  },

  async getEvent(eventId) {
    const raw = await readRaw(eventId);
    return raw ? toDomainEvent(raw) : null;
  },

  async createEvent(calendarId, draft: EventDraft) {
    return String(
      await Calendar.createEventAsync(calendarId, {
        title: draft.title,
        notes: draft.notes,
        startDate: draft.start,
        endDate: draft.end,
        allDay: false,
      }),
    );
  },

  async updateEvent(eventId, patch) {
    const current = await readRaw(eventId);
    if (!current) throw new Error('Событие не найдено в календаре.');
    // Обе платформы перезаписывают событие целиком: без этих полей пропали бы
    // напоминания календаря, место и часовой пояс, заданные мастером.
    const details: Partial<Calendar.Event> = {
      title: patch.title ?? current.title,
      notes: patch.notes ?? current.notes ?? '',
      startDate: patch.start ?? current.startDate,
      endDate: patch.end ?? current.endDate,
      allDay: current.allDay,
      location: current.location ?? '',
      alarms: current.alarms ?? [],
    };
    if (current.availability) details.availability = current.availability;
    if (Platform.OS === 'android') {
      if (current.timeZone) details.timeZone = current.timeZone;
      if (current.endTimeZone || current.timeZone) details.endTimeZone = current.endTimeZone || current.timeZone;
    } else if (current.url) {
      // На iOS timeZone читается в сокращённом виде, обратно его передавать нельзя.
      details.url = current.url;
    }
    await Calendar.updateEventAsync(eventId, details);
  },

  async deleteEvent(eventId) {
    await Calendar.deleteEventAsync(eventId);
  },
};
