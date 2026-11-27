/** Локальные уведомления. Push-сервер не используется. */
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { NOTIFICATION_PREFIX, type PlannedNotification } from '../domain/reminders';
import type { NotificationGateway, PermissionState } from '../services/ports';

export const CHANNEL_ID = 'appointments';

/** iOS хранит не более 64 отложенных уведомлений, Android — не более 500 будильников на приложение. */
const MAX_PENDING = Platform.OS === 'ios' ? 60 : 400;

export function configureNotifications(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Напоминания о записях',
    importance: Notifications.AndroidImportance.DEFAULT,
    sound: null,
  });
}

function toState(status: Notifications.NotificationPermissionsStatus): PermissionState {
  if (status.granted || status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return 'granted';
  return status.canAskAgain ? 'undetermined' : 'denied';
}

export const expoNotifications: NotificationGateway = {
  maxPending: MAX_PENDING,

  async getPermission() {
    return toState(await Notifications.getPermissionsAsync());
  },

  async requestPermission() {
    // На Android 13+ диалог разрешения появляется только после создания канала.
    await ensureChannel();
    return toState(
      await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: false, allowBadge: false } }),
    );
  },

  async getScheduled() {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    return all
      .filter((n) => n.identifier.startsWith(NOTIFICATION_PREFIX))
      .map((n) => ({
        id: n.identifier,
        signature: String(n.content.data?.signature ?? ''),
        fireAt: Number(n.content.data?.fireAt ?? 0),
        eventKey: String(n.content.data?.eventKey ?? ''),
      }));
  },

  async schedule(notification: PlannedNotification) {
    await ensureChannel();
    await Notifications.scheduleNotificationAsync({
      identifier: notification.id,
      content: {
        title: notification.title,
        body: notification.body,
        sound: false,
        data: {
          ...notification.data,
          signature: notification.signature,
          fireAt: notification.fireAt.getTime(),
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: notification.fireAt,
        channelId: CHANNEL_ID,
      },
    });
  },

  async cancel(id) {
    await Notifications.cancelScheduledNotificationAsync(id);
  },
};
