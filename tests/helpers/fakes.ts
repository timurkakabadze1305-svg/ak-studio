/** Поддельные календарь и уведомления плюс настоящий SQLite из Node для проверки сценариев. */
import type { SqlDriver, SqlValue } from '../../src/data/driver';
import { Store } from '../../src/data/store';
import type { ChannelAction } from '../../src/domain/channels';
import type { PlannedNotification } from '../../src/domain/reminders';
import type { CalendarEvent, CalendarInfo, Client, Service } from '../../src/domain/types';
import { createServices, type AppServices } from '../../src/services/app';
import { LinkBlockedError } from '../../src/services/errors';
import type {
  CalendarGateway, EventDraft, NotificationGateway, PermissionState, PickedContact, PickedFile,
} from '../../src/services/ports';

interface NodeStatement {
  run(...params: SqlValue[]): { changes: number | bigint };
  all(...params: SqlValue[]): unknown[];
}
interface NodeDatabase {
  exec(sql: string): void;
  prepare(sql: string): NodeStatement;
}

declare const process: { getBuiltinModule(name: string): unknown };

export function memoryDriver(): SqlDriver {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as {
    DatabaseSync: new (path: string) => NodeDatabase;
  };
  const db = new DatabaseSync(':memory:');
  return {
    async exec(sql) {
      db.exec(sql);
    },
    async run(sql, params = []) {
      return Number(db.prepare(sql).run(...params).changes);
    },
    async all<T>(sql: string, params: SqlValue[] = []) {
      return db.prepare(sql).all(...params).map((row) => ({ ...(row as object) })) as T[];
    },
  };
}

export class FakeCalendar implements CalendarGateway {
  permission: PermissionState = 'granted';
  calendars: CalendarInfo[] = [
    { id: 'cal', title: 'Записи', account: 'master@gmail.com', color: '#123456', writable: true, visible: true, isGoogle: true },
  ];
  events = new Map<string, CalendarEvent>();
  private counter = 0;

  async getPermission() {
    return this.permission;
  }
  async requestPermission() {
    this.permission = 'granted';
    return this.permission;
  }
  async listCalendars() {
    return this.calendars;
  }
  async getEvents(calendarId: string, from: Date, to: Date) {
    return [...this.events.values()]
      .filter((e) => e.calendarId === calendarId && e.start < to && (e.end > from || e.start >= from))
      .map((e) => ({ ...e }));
  }
  async getEvent(eventId: string) {
    const event = this.events.get(eventId);
    return event ? { ...event } : null;
  }
  async createEvent(calendarId: string, draft: EventDraft) {
    const id = String((this.counter += 1));
    this.events.set(id, { id, calendarId, allDay: false, recurring: false, cancelled: false, ...draft });
    return id;
  }
  async updateEvent(eventId: string, patch: Partial<EventDraft>) {
    const event = this.events.get(eventId);
    if (!event) throw new Error('not found');
    const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    this.events.set(eventId, { ...event, ...defined });
  }
  async deleteEvent(eventId: string) {
    this.events.delete(eventId);
  }

  /** Изменение «снаружи», как будто мастер правил Google Календарь. */
  move(eventId: string, start: Date) {
    const event = this.events.get(eventId)!;
    const length = event.end.getTime() - event.start.getTime();
    this.events.set(eventId, { ...event, start, end: new Date(start.getTime() + length) });
  }
}

export class FakeNotifications implements NotificationGateway {
  maxPending = 400;
  permission: PermissionState = 'granted';
  pending = new Map<string, PlannedNotification>();
  operations: string[] = [];

  async getPermission() {
    return this.permission;
  }
  async requestPermission() {
    this.permission = 'granted';
    return this.permission;
  }
  async getScheduled() {
    return [...this.pending.values()].map((n) => ({
      id: n.id,
      signature: n.signature,
      fireAt: n.fireAt.getTime(),
      eventKey: n.data.eventKey,
    }));
  }
  async schedule(notification: PlannedNotification) {
    this.operations.push(`schedule ${notification.id}`);
    this.pending.set(notification.id, notification);
  }
  async cancel(id: string) {
    this.operations.push(`cancel ${id}`);
    this.pending.delete(id);
  }
  list() {
    return [...this.pending.values()].sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime());
  }
}

export const ANNA: Client = {
  id: 'c1', name: 'Анна', phone: '+79123456789', telegram: 'anna_k', notes: '', createdAt: 1,
};
export const MANICURE: Service = {
  id: 's1', name: 'Маникюр', durationMin: 60, price: 1500, preparation: 'снимите старое покрытие', archived: false,
};
export const HAIRCUT: Service = {
  id: 's2', name: 'Стрижка', durationMin: 90, price: null, preparation: '', archived: false,
};

export interface TestWorld {
  services: AppServices;
  store: Store;
  calendar: FakeCalendar;
  notifications: FakeNotifications;
  opened: ChannelAction[];
  calls: string[];
  clipboardText: { value: string };
  picked: { value: PickedContact | null };
  clock: { now: Date };
  files: FakeFiles;
}

/** Поддельные файлы и ссылки: что «выберет» мастер и что отвечают адреса. */
export interface FakeFiles {
  pick: PickedFile | null;
  saved: PickedFile[];
  links: Map<string, string>;
  fetched: string[];
  opened: string[];
}

export async function createWorld(options: { seed?: boolean; onboarded?: boolean; now?: Date } = {}): Promise<TestWorld> {
  const { seed = true, onboarded = true } = options;
  const clock = { now: options.now ?? new Date(2026, 10, 27, 10, 0) };
  const store = await Store.open(memoryDriver());
  const calendar = new FakeCalendar();
  const notifications = new FakeNotifications();
  const opened: ChannelAction[] = [];
  const calls: string[] = [];
  const clipboardText = { value: '' };
  const picked: { value: PickedContact | null } = { value: null };
  const files: FakeFiles = { pick: null, saved: [], links: new Map(), fetched: [], opened: [] };

  if (onboarded) {
    await store.saveSettings({ ...(await store.getSettings()), calendarId: 'cal', onboardingDone: true });
  }
  if (seed) {
    await store.saveClient(ANNA);
    await store.saveService(MANICURE);
    await store.saveService(HAIRCUT);
  }

  const services = createServices(store, {
    calendar,
    notifications,
    messenger: {
      async open(action) {
        opened.push(action);
      },
      async share(text) {
        opened.push({ type: 'share', text });
      },
      async call(phone) {
        calls.push(phone);
      },
    },
    contacts: { pick: async () => picked.value },
    files: {
      pickText: async () => files.pick,
      async saveText(name, text) {
        files.saved.push({ name, text });
        return 'saved' as const;
      },
      async fetchText(url) {
        files.fetched.push(url);
        const answer = files.links.get(url);
        if (answer === undefined) throw new LinkBlockedError();
        return answer;
      },
      async openLink(url) {
        files.opened.push(url);
      },
    },
    clipboard: {
      read: async () => clipboardText.value,
      write: async (text) => {
        clipboardText.value = text;
      },
    },
    system: {
      platform: 'android',
      hasExactAlarms: async () => true,
      requestExactAlarms: async () => true,
      openAppSettings: async () => {},
    },
    now: () => new Date(clock.now.getTime()),
  });

  return { services, store, calendar, notifications, opened, calls, clipboardText, picked, clock, files };
}
