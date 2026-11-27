/**
 * Офлайн-драйвер SQLite для PWA на базе sql.js (WASM) с автосохранением в IndexedDB
 * (и резервным сохранением в localStorage). 100% локально, без CDN.
 */
import initSqlJs from 'sql.js/dist/sql-wasm.js';

import type { SqlDriver, SqlValue } from '../data/driver';
import { UserError } from '../services/errors';

export const DATABASE_NAME = 'zapisi.db';

const IDB_NAME = 'zapisi-sqlite-v1';
const IDB_STORE = 'files';
/** Сюда база пишется, только если IndexedDB отказал; тогда эта копия — самая свежая. */
const LS_FALLBACK_PREFIX = 'zapisi.sqlite.v2.';
/** Ключ прежней сборки: она не удаляла старую копию, поэтому он читается, только если в IndexedDB пусто. */
const LS_LEGACY_PREFIX = 'zapisi.sqlite.b64.';

interface SqlJsDatabase {
  exec(sql: string, params?: SqlValue[]): { columns: string[]; values: SqlValue[][] }[];
  run(sql: string, params?: SqlValue[]): void;
  getRowsModified(): number;
  export(): Uint8Array;
}

interface SqlJsStatic {
  Database: new (data?: Uint8Array) => SqlJsDatabase;
}

let connection: Promise<IDBDatabase> | null = null;

function openIdb(): Promise<IDBDatabase> {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB недоступен'));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        // Браузер может закрыть соединение (очистка данных, обновление) — тогда откроем заново.
        req.result.onclose = () => {
          connection = null;
        };
        req.result.onversionchange = () => {
          req.result.close();
          connection = null;
        };
        resolve(req.result);
      };
      req.onerror = () => reject(req.error ?? new Error('Не удалось открыть IndexedDB'));
    }).catch((error: unknown) => {
      connection = null;
      throw error;
    });
  }
  return connection;
}

function readFallback(key: string): Uint8Array | undefined {
  const b64 = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  if (!b64) return undefined;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** undefined — базы ещё нет. Ошибка чтения не превращается в «пустую базу»: иначе она затёрла бы данные. */
async function loadBytes(name: string): Promise<Uint8Array | undefined> {
  const fallback = readFallback(LS_FALLBACK_PREFIX + name);
  if (fallback) return fallback;
  let db: IDBDatabase;
  try {
    db = await openIdb();
  } catch {
    // IndexedDB нет вовсе (приватный режим): работаем через localStorage.
    return readFallback(LS_LEGACY_PREFIX + name);
  }
  const saved = await new Promise<Uint8Array | undefined>((resolve, reject) => {
    const fail = () =>
      reject(new UserError('Не удалось прочитать сохранённые данные. Закройте другие вкладки приложения и повторите.'));
    try {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(name);
      req.onsuccess = () => {
        const val = req.result;
        resolve(val instanceof Uint8Array ? val : val ? new Uint8Array(val as ArrayBuffer) : undefined);
      };
      req.onerror = fail;
    } catch {
      fail();
    }
  });
  return saved ?? readFallback(LS_LEGACY_PREFIX + name);
}

async function saveBytes(name: string, data: Uint8Array): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(data, name);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Ошибка записи IndexedDB'));
      tx.onabort = () => reject(tx.error ?? new Error('Запись в IndexedDB прервана'));
    });
    if (typeof localStorage !== 'undefined') localStorage.removeItem(LS_FALLBACK_PREFIX + name);
  } catch {
    try {
      if (typeof localStorage === 'undefined') throw new Error('Хранилище недоступно');
      let bin = '';
      for (let i = 0; i < data.length; i += 1) bin += String.fromCharCode(data[i]!);
      localStorage.setItem(LS_FALLBACK_PREFIX + name, btoa(bin));
    } catch (error) {
      console.warn('Не удалось сохранить базу данных локально', error);
      throw new UserError('Не удалось сохранить данные в браузере: проверьте свободное место и сохраните резервную копию.');
    }
  }
}

let sqlPromise: Promise<SqlJsStatic> | null = null;

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    const loader = initSqlJs as unknown as (config?: { locateFile?: (file: string) => string }) => Promise<SqlJsStatic>;
    sqlPromise = loader({ locateFile: () => './sql-wasm.wasm' }).catch((error: unknown) => {
      sqlPromise = null;
      throw error;
    });
  }
  return sqlPromise;
}

/** Просим браузер не удалять данные при нехватке места (отказ ничего не ломает). */
function requestPersistentStorage(): void {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  void storage?.persist?.().catch(() => undefined);
}

export async function openSqliteDriver(name = DATABASE_NAME): Promise<SqlDriver> {
  requestPersistentStorage();
  const SQL = await getSqlJs();
  const existing = await loadBytes(name);
  const db = existing ? new SQL.Database(existing) : new SQL.Database();

  let batches = 0;
  let dirty = false;
  const persist = async (): Promise<void> => {
    if (batches > 0) {
      dirty = true;
      return;
    }
    dirty = false;
    await saveBytes(name, db.export());
  };

  return {
    async exec(sql: string) {
      db.exec(sql);
      await persist();
    },

    async run(sql: string, params: SqlValue[] = []) {
      db.run(sql, params);
      const changes = db.getRowsModified();
      await persist();
      return changes;
    },

    async batch<T>(work: () => Promise<T>): Promise<T> {
      batches += 1;
      try {
        return await work();
      } finally {
        batches -= 1;
        // Даже при ошибке сохраняем то, что успели: повторный импорт ничего не задвоит.
        if (batches === 0 && dirty) await persist();
      }
    },

    async all<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
      const results = db.exec(sql, params);
      const first = results[0];
      if (!first) return [];
      const { columns, values } = first;
      return values.map((row) => {
        const obj: Record<string, SqlValue> = {};
        for (let i = 0; i < columns.length; i += 1) {
          obj[columns[i]!] = row[i] ?? null;
        }
        return obj as T;
      });
    },
  };
}
