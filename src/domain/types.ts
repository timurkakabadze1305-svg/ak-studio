/** Основные сущности приложения. Время записи здесь не хранится: оно всегда берётся из календаря. */
import type { CurrencyCode } from './currency';

export type { CurrencyCode } from './currency';

export interface Client {
  id: string;
  name: string;
  /** Номер в международном формате (+79123456789) или пустая строка. */
  phone: string;
  /** Username Telegram без «@» или пустая строка. */
  telegram: string;
  notes: string;
  createdAt: number;
}

export interface Service {
  id: string;
  name: string;
  durationMin: number;
  /** null — цена не заполнена и в сообщение не попадает. */
  price: number | null;
  /** Валюта услуги; если не указана — берётся валюта по умолчанию из настроек. */
  currency?: CurrencyCode;
  /** Пустая строка — блока подготовки в сообщении нет. */
  preparation: string;
  /** Удалённые услуги, на которые ссылаются записи, остаются в архиве. */
  archived: boolean;
}

export type AppointmentStatus = 'scheduled' | 'cancelled';

export interface Appointment {
  /** Собственный ID записи: дублируется в служебной метке события. */
  uid: string;
  eventId: string;
  /** Для повторяющихся событий — отпечаток конкретного повтора, иначе пустая строка. */
  occurrence: string;
  calendarId: string;
  clientId: string;
  serviceId: string;
  status: AppointmentStatus;
  /** Валюта конкретной записи; если не задана — берётся из услуги или настроек. */
  currency?: CurrencyCode;
  /** Предпочитаемый канал напоминания для этой записи (SMS, Telegram, WhatsApp). */
  reminderChannel?: ChannelId;
  /** Индивидуальные смещения напоминаний (в минутах до визита); пусто/не задано — общие правила. */
  reminderOffsetsMin?: number[];
}

export type MessageType = 'client_reminder' | 'message';
export type LogStatus = 'sent' | 'cleared';

export interface ReminderLogEntry {
  id: number;
  appointmentUid: string;
  type: MessageType;
  status: LogStatus;
  markedAt: number;
  /** Отпечаток времени визита: после переноса прежняя отметка перестаёт действовать. */
  slotHash: string;
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  title: string;
  notes: string;
  start: Date;
  end: Date;
  allDay: boolean;
  recurring: boolean;
  cancelled: boolean;
}

export interface CalendarInfo {
  id: string;
  title: string;
  account: string;
  color: string;
  writable: boolean;
  /** Android: календарь, скрытый в приложении календаря, не отдаёт события. */
  visible: boolean;
  isGoogle: boolean;
}

export type ReminderKind = 'master' | 'client';

export interface ReminderRule {
  id: string;
  offsetMin: number;
  /** master — напомнить мастеру о визите; client — предложить отправить напоминание клиенту. */
  kind: ReminderKind;
  enabled: boolean;
}

export interface QuietHours {
  enabled: boolean;
  /** «ЧЧ:ММ» */
  from: string;
  to: string;
}

export type ChannelId = 'sms' | 'whatsapp' | 'telegram' | 'viber' | 'other';

/** Решения мастера при импорте: они важнее правил распознавания и действуют в следующий раз. */
export interface ImportMemory {
  /** Первые слова имён, которые мастер признал клиентами (нижний регистр, «е» вместо «ё»). */
  personNames: string[];
  /** Названия событий (titleKey), которые мастер отметил как «клиент». */
  includedTitles: string[];
  /** Названия событий (titleKey), которые мастер отметил как «не клиент». */
  ignoredTitles: string[];
}

export interface Settings {
  onboardingDone: boolean;
  importMemory: ImportMemory;
  /** Когда последний раз сохраняли резервную копию (мс); 0 — ни разу. */
  lastBackupAt: number;
  calendarId: string | null;
  reminderRules: ReminderRule[];
  quietHours: QuietHours;
  template: string;
  countryCode: string;
  currency: CurrencyCode;
  defaultChannel: ChannelId;
  workStart: string;
  workEnd: string;
  slotStepMin: number;
  channels: Record<ChannelId, boolean>;
}
