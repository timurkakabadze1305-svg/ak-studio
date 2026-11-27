import { openDatabaseAsync } from 'expo-sqlite';

import type { SqlDriver, SqlValue } from '../data/driver';

export const DATABASE_NAME = 'zapisi.db';

export async function openSqliteDriver(name = DATABASE_NAME): Promise<SqlDriver> {
  const db = await openDatabaseAsync(name);
  await db.execAsync('PRAGMA journal_mode = WAL;');
  return {
    exec: (sql) => db.execAsync(sql),
    async run(sql: string, params: SqlValue[] = []) {
      return (await db.runAsync(sql, params)).changes;
    },
    all<T>(sql: string, params: SqlValue[] = []) {
      return db.getAllAsync<T>(sql, params);
    },
  };
}
