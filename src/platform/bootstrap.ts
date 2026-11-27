/** Единая точка сборки приложения: используется интерфейсом и фоновой задачей. */
import { Store } from '../data/store';
import { createServices, type AppServices } from '../services/app';
import { expoCalendar } from './calendar';
import { clipboard, contacts, files, messenger, system } from './device';
import { expoNotifications } from './notifications';
import { openSqliteDriver } from './sqlite';

let instance: Promise<AppServices> | null = null;

export function getServices(): Promise<AppServices> {
  if (!instance) {
    instance = (async () => {
      const store = await Store.open(await openSqliteDriver());
      return createServices(store, {
        calendar: expoCalendar,
        notifications: expoNotifications,
        messenger,
        contacts,
        clipboard,
        system,
        files,
        now: () => new Date(),
      });
    })().catch((error: unknown) => {
      instance = null; // следующая попытка начнёт заново
      throw error;
    });
  }
  return instance;
}
