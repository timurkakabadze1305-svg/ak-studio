/** Интерфейсы к возможностям телефона. Реализации — в src/platform, в тестах — подделки. */
import type { ContactDraft } from '../domain/contactText';
import type { ChannelAction } from '../domain/channels';
import type { PlannedNotification } from '../domain/reminders';
import type { CalendarEvent, CalendarInfo } from '../domain/types';

export type PermissionState = 'granted' | 'denied' | 'undetermined';

export interface EventDraft {
  title: string;
  notes: string;
  start: Date;
  end: Date;
}

export interface CalendarGateway {
  getPermission(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  listCalendars(): Promise<CalendarInfo[]>;
  /** События календаря, пересекающиеся с интервалом [from, to). */
  getEvents(calendarId: string, from: Date, to: Date): Promise<CalendarEvent[]>;
  /** null — события нет (удалено). Прочие ошибки пробрасываются. */
  getEvent(eventId: string): Promise<CalendarEvent | null>;
  createEvent(calendarId: string, draft: EventDraft): Promise<string>;
  updateEvent(eventId: string, patch: Partial<EventDraft>): Promise<void>;
  deleteEvent(eventId: string): Promise<void>;
  /** Массовое создание одним сохранением; ID — в порядке черновиков. Нет метода — события создаются по одному. */
  createEvents?(calendarId: string, drafts: EventDraft[]): Promise<string[]>;
  /** Календарь хранится самим приложением: в резервную копию входят все его события. */
  ownsEvents?: boolean;
}

export interface PickedFile {
  name: string;
  text: string;
}

export type FileKind = 'calendar' | 'list' | 'backup';

export interface FilesGateway {
  /** null — мастер закрыл выбор файла. */
  pickText(kind: FileKind): Promise<PickedFile | null>;
  saveText(name: string, text: string, mimeType: string): Promise<'saved' | 'cancelled'>;
  /** Читает файл по ссылке. LinkBlockedError — сайт или сеть не дали прочитать ссылку. */
  fetchText(url: string): Promise<string>;
  /** Открывает ссылку в браузере, чтобы скачать файл вручную. */
  openLink(url: string): Promise<void>;
}

export interface ScheduledInfo {
  id: string;
  signature: string;
  /** Назначенное время (мс). */
  fireAt: number;
  eventKey: string;
}

export interface NotificationGateway {
  /** Сколько отложенных уведомлений разрешает система. */
  maxPending: number;
  getPermission(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  /** Только уведомления, созданные этим приложением для записей. */
  getScheduled(): Promise<ScheduledInfo[]>;
  schedule(notification: PlannedNotification): Promise<void>;
  cancel(id: string): Promise<void>;
}

export interface Messenger {
  /** Открывает мессенджер с готовым текстом. Ничего не отправляет само. */
  open(action: ChannelAction): Promise<void>;
  share(text: string): Promise<void>;
  call(phone: string): Promise<void>;
}

export interface PickedContact {
  name: string;
  phones: string[];
}

export interface ContactsGateway {
  /** null — мастер закрыл список, не выбрав контакт. */
  pick(): Promise<PickedContact | null>;
}

export interface ClipboardGateway {
  read(): Promise<string>;
  write(text: string): Promise<void>;
}

export interface SystemGateway {
  platform: 'android' | 'ios';
  /** Android 12+: разрешены ли точные будильники. На iOS всегда true. */
  hasExactAlarms(): Promise<boolean>;
  requestExactAlarms(): Promise<boolean>;
  openAppSettings(): Promise<void>;
}

/** Данные из «Поделиться», приведённые к черновику клиента. */
export type SharedContact = ContactDraft;
