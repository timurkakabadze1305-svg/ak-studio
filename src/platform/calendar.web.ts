/** Локальный офлайн-календарь для PWA (хранение событий в localStorage). */
import { newId } from '../domain/id';
import type { CalendarEvent, CalendarInfo } from '../domain/types';
import { UserError } from '../services/errors';
import type { CalendarGateway, EventDraft } from '../services/ports';

const STORAGE_KEY = 'zapisi.web.calendar.v1';
const DEFAULT_CALENDAR_ID = 'local-default';

interface StoredEvent {
  id: string;
  calendarId: string;
  title: string;
  notes: string;
  start: string;
  end: string;
  allDay: boolean;
  recurring: boolean;
  cancelled: boolean;
}

const DEFAULT_CALENDAR: CalendarInfo = {
  id: DEFAULT_CALENDAR_ID,
  title: 'Мои записи (локальный)',
  account: 'Это устройство (PWA)',
  color: '#4b57b5',
  writable: true,
  visible: true,
  isGoogle: false,
};

/** Разобранные события кэшируются: после импорта их тысячи, а сверка читает их по одному. */
let cache: { raw: string; events: StoredEvent[]; byId: Map<string, StoredEvent> } | null = null;

function load(): NonNullable<typeof cache> {
  const raw = (typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null) ?? '[]';
  if (cache?.raw === raw) return cache;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  if (!Array.isArray(parsed)) {
    // Повреждённые данные не затираются молча: копия остаётся рядом, её можно достать.
    localStorage.setItem(`${STORAGE_KEY}.broken`, raw);
    parsed = [];
  }
  const events = parsed as StoredEvent[];
  cache = { raw, events, byId: new Map(events.map((e) => [e.id, e])) };
  return cache;
}

/** Копия списка: неудачная запись не должна портить кэш. */
const readAll = (): StoredEvent[] => [...load().events];

function writeAll(events: StoredEvent[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(events));
  } catch {
    throw new UserError(
      'Память браузера для календаря переполнена. Импортируйте без прошедших записей или освободите место.',
    );
  }
}

function stored(calendarId: string, draft: EventDraft): StoredEvent {
  return {
    id: `evt_${newId()}`,
    calendarId,
    title: draft.title,
    notes: draft.notes,
    start: draft.start.toISOString(),
    end: draft.end.toISOString(),
    allDay: false,
    recurring: false,
    cancelled: false,
  };
}

function toDomain(raw: StoredEvent): CalendarEvent | null {
  const start = new Date(raw.start);
  if (Number.isNaN(start.getTime())) return null;
  const parsedEnd = new Date(raw.end);
  const end = Number.isNaN(parsedEnd.getTime()) ? start : parsedEnd;
  return {
    id: raw.id,
    calendarId: raw.calendarId,
    title: raw.title ?? '',
    notes: raw.notes ?? '',
    start,
    end,
    allDay: Boolean(raw.allDay),
    recurring: Boolean(raw.recurring),
    cancelled: Boolean(raw.cancelled),
  };
}

export const expoCalendar: CalendarGateway = {
  async getPermission() {
    return 'granted';
  },

  async requestPermission() {
    return 'granted';
  },

  async listCalendars(): Promise<CalendarInfo[]> {
    return [DEFAULT_CALENDAR];
  },

  async getEvents(calendarId, from, to) {
    return readAll()
      .filter((e) => e.calendarId === calendarId)
      .map(toDomain)
      .filter((e): e is CalendarEvent => e !== null)
      .filter((e) => e.start < to && (e.end > from || e.start >= from));
  },

  async getEvent(eventId) {
    const found = load().byId.get(eventId);
    return found ? toDomain(found) : null;
  },

  async createEvent(calendarId, draft: EventDraft) {
    const event = stored(calendarId, draft);
    writeAll([...readAll(), event]);
    return event.id;
  },

  async createEvents(calendarId, drafts: EventDraft[]) {
    const added = drafts.map((draft) => stored(calendarId, draft));
    if (added.length) writeAll([...readAll(), ...added]);
    return added.map((e) => e.id);
  },

  ownsEvents: true,

  async updateEvent(eventId, patch) {
    const events = readAll();
    const index = events.findIndex((e) => e.id === eventId);
    if (index === -1) throw new Error('Событие не найдено в календаре.');
    const current = events[index]!;
    events[index] = {
      ...current,
      title: patch.title ?? current.title,
      notes: patch.notes ?? current.notes,
      start: patch.start ? patch.start.toISOString() : current.start,
      end: patch.end ? patch.end.toISOString() : current.end,
    };
    writeAll(events);
  },

  async deleteEvent(eventId) {
    const events = readAll().filter((e) => e.id !== eventId);
    writeAll(events);
  },
};
