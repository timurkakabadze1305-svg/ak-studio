/** В PWA фоновая синхронизация ОС не требуется: сверка выполняется при открытии и по таймеру. */
export const SYNC_TASK = 'zapisi-calendar-sync';

export async function registerBackgroundSync(): Promise<void> {
  // No-op на Web.
}
