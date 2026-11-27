/** Минимальный интерфейс SQLite: на устройстве — expo-sqlite, в тестах — node:sqlite. */

export type SqlValue = string | number | null;

export interface SqlDriver {
  /** Выполняет скрипт из нескольких выражений без параметров. */
  exec(sql: string): Promise<void>;
  /** Выполняет одно выражение и возвращает число изменённых строк. */
  run(sql: string, params?: SqlValue[]): Promise<number>;
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  /** Много записей подряд с одним сохранением на диск в конце (важно для браузера). */
  batch?<T>(work: () => Promise<T>): Promise<T>;
}
