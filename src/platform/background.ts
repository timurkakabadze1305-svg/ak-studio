/**
 * Фоновая сверка с календарём. На iOS система запускает такие задачи, когда сочтёт нужным,
 * поэтому они только дополняют заранее запланированные уведомления.
 */
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { getServices } from './bootstrap';

export const SYNC_TASK = 'zapisi-calendar-sync';

// Задача объявляется при загрузке модуля: система может запустить приложение без интерфейса.
TaskManager.defineTask(SYNC_TASK, async () => {
  try {
    const services = await getServices();
    await services.sync.sync();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (error) {
    console.warn('Фоновая синхронизация не удалась', error);
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundSync(): Promise<void> {
  try {
    if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available) return;
    await BackgroundTask.registerTaskAsync(SYNC_TASK, { minimumInterval: 30 });
  } catch (error) {
    // Без фоновой задачи приложение работает: сверка выполняется при каждом открытии.
    console.warn('Фоновая задача не зарегистрирована', error);
  }
}
