import type { SqlDriver } from './driver';

/** Каждая следующая версия схемы добавляется в конец списка; уже выпущенные миграции не меняются. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    telegram TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS services (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    duration_min INTEGER NOT NULL CHECK (duration_min > 0),
    price REAL,
    preparation TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS appointments (
    uid TEXT PRIMARY KEY NOT NULL,
    event_id TEXT NOT NULL,
    occurrence TEXT NOT NULL DEFAULT '',
    calendar_id TEXT NOT NULL,
    client_id TEXT NOT NULL,
    service_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'scheduled'
  );
  CREATE INDEX IF NOT EXISTS idx_appointments_calendar ON appointments (calendar_id);
  CREATE INDEX IF NOT EXISTS idx_appointments_client ON appointments (client_id);
  CREATE TABLE IF NOT EXISTS reminder_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    appointment_uid TEXT NOT NULL,
    type TEXT NOT NULL,
    status TEXT NOT NULL,
    marked_at INTEGER NOT NULL,
    slot_hash TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_reminder_log_appointment ON reminder_log (appointment_uid);
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  `,
  `
  ALTER TABLE services ADD COLUMN currency TEXT NOT NULL DEFAULT '';
  ALTER TABLE appointments ADD COLUMN currency TEXT NOT NULL DEFAULT '';
  ALTER TABLE appointments ADD COLUMN reminder_channel TEXT NOT NULL DEFAULT '';
  ALTER TABLE appointments ADD COLUMN reminder_offsets TEXT NOT NULL DEFAULT '';
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export async function migrate(db: SqlDriver): Promise<void> {
  const rows = await db.all<{ user_version: number }>('PRAGMA user_version');
  const current = Number(rows[0]?.user_version ?? 0);
  if (current > SCHEMA_VERSION) {
    throw new Error('База данных создана более новой версией приложения. Обновите приложение.');
  }
  for (let version = current; version < SCHEMA_VERSION; version += 1) {
    // Скрипт и номер версии применяются одной транзакцией: обрыв не оставит базу наполовину обновлённой.
    await db.exec(`BEGIN;\n${MIGRATIONS[version]}\nPRAGMA user_version = ${version + 1};\nCOMMIT;`);
  }
}
