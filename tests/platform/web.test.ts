/**
 * @jest-environment node
 */
/** Браузерные адаптеры: хранение базы и календаря, чтение ссылок и скорость большого переноса. */
import { Store } from '../../src/data/store';
import { createServices, type AppServices } from '../../src/services/app';
import { DEFAULT_CHOICES, readCalendar } from '../../src/services/importer';

declare function require(name: string): any;
declare const globalThis: Record<string, any>;

jest.mock('sql.js/dist/sql-wasm.js', () => {
  const real = jest.requireActual('sql.js/dist/sql-wasm.js');
  // Тесты запускаются из папки проекта: путь считается от неё.
  const wasm = jest.requireActual('path').resolve('node_modules/sql.js/dist/sql-wasm.wasm');
  return { __esModule: true, default: () => real({ locateFile: () => wasm }) };
});

/** Память браузера: переживает «перезагрузку страницы» внутри одного теста. */
const disk = { files: new Map<string, Uint8Array>(), local: new Map<string, string>(), puts: 0, failRead: false, quota: Infinity };

function installBrowser() {
  globalThis.localStorage = {
    getItem: (k: string) => disk.local.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > disk.quota) throw new Error('QuotaExceededError');
      disk.local.set(k, v);
    },
    removeItem: (k: string) => disk.local.delete(k),
  };
  const later = (fn: () => void) => void Promise.resolve().then(fn);
  const database = {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const tx: any = {
        objectStore: () => ({
          get: (key: string) => {
            const req: any = {};
            later(() => {
              if (disk.failRead) req.onerror?.();
              else {
                req.result = disk.files.get(key);
                req.onsuccess?.();
              }
            });
            return req;
          },
          put: (value: Uint8Array, key: string) => {
            disk.puts += 1;
            disk.files.set(key, value.slice());
            later(() => tx.oncomplete?.());
          },
        }),
      };
      return tx;
    },
  };
  globalThis.indexedDB = {
    open: () => {
      const req: any = { result: database };
      later(() => req.onsuccess?.());
      return req;
    },
  };
}

beforeEach(() => {
  disk.files.clear();
  disk.local.clear();
  Object.assign(disk, { puts: 0, failRead: false, quota: Infinity });
  installBrowser();
  jest.resetModules();
});

/** «Открыть приложение в браузере»: свежие модули поверх той же памяти. */
async function openApp(now = new Date(2026, 10, 27, 10, 0)): Promise<AppServices> {
  const { openSqliteDriver } = require('../../src/platform/sqlite.web');
  const { expoCalendar } = require('../../src/platform/calendar.web');
  const store = await Store.open(await openSqliteDriver());
  const none: any = {};
  const services = createServices(store, {
    calendar: expoCalendar,
    notifications: {
      maxPending: 200,
      getPermission: async () => 'granted' as const,
      requestPermission: async () => 'granted' as const,
      getScheduled: async () => [],
      schedule: async () => {},
      cancel: async () => {},
    },
    messenger: none, contacts: none, clipboard: none, system: none, files: none,
    now: () => now,
  });
  await store.saveSettings({ ...(await store.getSettings()), calendarId: 'local-default', onboardingDone: true });
  return services;
}

const clientList = Array.from({ length: 300 }, (_, i) => `Анна Клиентова ${i} +7999${String(5000000 + i)}`).join('\n');

function bigCalendar(count: number) {
  const pad = (n: number) => String(n).padStart(2, '0');
  const lines = ['BEGIN:VCALENDAR'];
  for (let i = 0; i < count; i += 1) {
    const d = new Date(2026, 10, 27 - 300 + Math.floor(i / 4), 9 + (i % 4) * 2);
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}0000`;
    lines.push('BEGIN:VEVENT', `UID:v${i}`, `SUMMARY:Анна маникюр +7999${String(5000000 + (i % 300))}`, `DTSTART:${stamp}`, 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR'].join('\r\n');
}

describe('перенос в браузере', () => {
  it('300 клиентов и 2000 записей: быстро, с одним сохранением на перенос и переживает перезагрузку', async () => {
    const app = await openApp();
    disk.puts = 0;
    let started = Date.now();
    await app.importer.importList(clientList);
    const listMs = Date.now() - started;
    const listPuts = disk.puts;

    disk.puts = 0;
    started = Date.now();
    await app.importer.importCalendar(readCalendar(bigCalendar(2000), app.now()), DEFAULT_CHOICES);
    const calendarMs = Date.now() - started;
    const calendarPuts = disk.puts;

    disk.puts = 0;
    started = Date.now();
    await app.sync.sync();
    const syncMs = Date.now() - started;
    console.log(
      `Браузерные адаптеры: список 300 — ${listMs} мс (${listPuts} сохр.), календарь 2000 — ${calendarMs} мс ` +
        `(${calendarPuts} сохр.), синхронизация после — ${syncMs} мс (${disk.puts} сохр.)`,
    );
    expect(listPuts).toBe(1);
    expect(calendarPuts).toBe(1);
    expect(listMs + calendarMs + syncMs).toBeLessThan(20_000);

    jest.resetModules();
    const reloaded = await openApp();
    expect(await reloaded.store.listClients()).toHaveLength(300);
    const appointments = await reloaded.store.listAllAppointments();
    expect(appointments).toHaveLength(2000);
    expect(appointments.every((a) => a.status === 'scheduled')).toBe(true);
  });

  it('копия из одного браузера восстанавливается в другом вместе с событиями без клиента', async () => {
    const first = await openApp();
    await first.importer.importList('Мария +79990001122');
    await first.calendar.createEvent('local-default', {
      title: 'Моё окно', notes: '', start: new Date(2026, 11, 1, 9), end: new Date(2026, 11, 1, 10),
    });
    const { content } = await first.backup.export();

    disk.files.clear();
    disk.local.clear();
    jest.resetModules();
    const second = await openApp();
    await second.backup.restore(content);
    expect((await second.store.listClients()).map((c) => c.name)).toEqual(['Мария']);
    const events = await second.calendar.getEvents('local-default', new Date(2026, 0, 1), new Date(2028, 0, 1));
    expect(events.map((e) => e.title)).toEqual(['Моё окно']);
    await second.backup.restore(content);
    expect(await second.calendar.getEvents('local-default', new Date(2026, 0, 1), new Date(2028, 0, 1))).toHaveLength(1);
  });

  it('ошибка чтения хранилища не заменяет данные пустой базой', async () => {
    const app = await openApp();
    await app.importer.importList('Мария +79990001122');
    const saved = disk.files.get('zapisi.db');
    disk.failRead = true;
    jest.resetModules();
    await expect(openApp()).rejects.toThrow('Не удалось прочитать');
    expect(disk.files.get('zapisi.db')).toBe(saved);
  });

  it('переполненная память календаря даёт понятную ошибку и не портит события', async () => {
    const app = await openApp();
    const draft = { title: 'A', notes: '', start: new Date(2026, 11, 1, 9), end: new Date(2026, 11, 1, 10) };
    const id = await app.calendar.createEvent('local-default', draft);
    disk.quota = 300;
    await expect(app.calendar.createEvents!('local-default', [draft, draft, draft])).rejects.toThrow('переполнена');
    expect(await app.calendar.getEvent(id)).not.toBeNull();
    expect(await app.calendar.getEvents('local-default', new Date(2026, 0, 1), new Date(2028, 0, 1))).toHaveLength(1);
  });
});

describe('ссылка на календарь', () => {
  const load = () => require('../../src/platform/device.web').files;

  it('читает текст, а запрет браузера отличает от ошибки сервера', async () => {
    globalThis.fetch = jest.fn(async () => new Response('BEGIN:VCALENDAR', { status: 200 }));
    await expect(load().fetchText('https://example.com/a.ics')).resolves.toBe('BEGIN:VCALENDAR');
    globalThis.fetch = jest.fn(async () => new Response('', { status: 404 }));
    await expect(load().fetchText('https://example.com/a.ics')).rejects.toThrow('404');
    globalThis.fetch = jest.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(load().fetchText('https://example.com/a.ics')).rejects.toMatchObject({ name: 'LinkBlockedError' });
    await expect(load().fetchText('https://example.com/a.ics')).rejects.toThrow('CORS');
  });

  it('без интернета говорит именно об этом', async () => {
    globalThis.fetch = jest.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    try {
      await expect(load().fetchText('https://example.com/a.ics')).rejects.toThrow('Нет интернета');
    } finally {
      if (original) Object.defineProperty(globalThis, 'navigator', original);
    }
  });
});
