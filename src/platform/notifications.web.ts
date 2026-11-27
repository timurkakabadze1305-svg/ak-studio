/** Локальные веб-уведомления для PWA (Web Notification API + Service Worker + localStorage). */
import { NOTIFICATION_PREFIX, type PlannedNotification } from '../domain/reminders';
import type { NotificationGateway, PermissionState, ScheduledInfo } from '../services/ports';

export const CHANNEL_ID = 'appointments';
const STORAGE_KEY = 'zapisi.web.notifications.v1';
const MAX_PENDING = 200;
const TICK_INTERVAL_MS = 30_000;

interface StoredNotification extends ScheduledInfo {
  title: string;
  body: string;
  data: Record<string, unknown>;
}

let tickerStarted = false;

function readAll(): StoredNotification[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredNotification[]) : [];
  } catch {
    return [];
  }
}

function writeAll(items: StoredNotification[]): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

async function deliver(item: StoredNotification): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(item.title, {
          body: item.body,
          tag: item.id,
          icon: './icons/icon-192.png',
          badge: './icons/icon-192.png',
          silent: true,
          data: item.data,
        });
        return;
      }
    }
    new Notification(item.title, {
      body: item.body,
      tag: item.id,
      icon: './icons/icon-192.png',
      silent: true,
      data: item.data,
    });
  } catch (error) {
    console.warn('Не удалось показать веб-уведомление', error);
  }
}

function checkDue(): void {
  const now = Date.now();
  const items = readAll();
  const remaining: StoredNotification[] = [];
  const due: StoredNotification[] = [];
  for (const item of items) {
    if (item.fireAt <= now) {
      // Не показываем слишком старые (> 1 часа) просроченные уведомления.
      if (now - item.fireAt <= 60 * 60 * 1000) due.push(item);
    } else {
      remaining.push(item);
    }
  }
  if (due.length > 0 || remaining.length !== items.length) {
    writeAll(remaining);
    for (const item of due) void deliver(item);
  }
}

export function configureNotifications(): void {
  if (tickerStarted || typeof window === 'undefined') return;
  tickerStarted = true;
  checkDue();
  window.setInterval(checkDue, TICK_INTERVAL_MS);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkDue();
    });
  }
}

function mapPermission(): PermissionState {
  if (typeof Notification === 'undefined') return 'denied';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  return 'undetermined';
}

export const expoNotifications: NotificationGateway = {
  maxPending: MAX_PENDING,

  async getPermission() {
    return mapPermission();
  },

  async requestPermission() {
    if (typeof Notification === 'undefined') return 'denied';
    try {
      const result = await Notification.requestPermission();
      return result === 'granted' ? 'granted' : result === 'denied' ? 'denied' : 'undetermined';
    } catch {
      return mapPermission();
    }
  },

  async getScheduled() {
    return readAll()
      .filter((n) => n.id.startsWith(NOTIFICATION_PREFIX))
      .map(({ id, signature, fireAt, eventKey }) => ({ id, signature, fireAt, eventKey }));
  },

  async schedule(notification: PlannedNotification) {
    const items = readAll().filter((n) => n.id !== notification.id);
    items.push({
      id: notification.id,
      signature: notification.signature,
      fireAt: notification.fireAt.getTime(),
      eventKey: notification.data.eventKey,
      title: notification.title,
      body: notification.body,
      data: {
        ...notification.data,
        signature: notification.signature,
        fireAt: notification.fireAt.getTime(),
      },
    });
    writeAll(items);
  },

  async cancel(id) {
    writeAll(readAll().filter((n) => n.id !== id));
  },
};
