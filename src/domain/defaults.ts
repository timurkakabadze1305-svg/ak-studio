import { DEFAULT_CURRENCY, isCurrencyCode } from './currency';
import type { ChannelId, Settings } from './types';

export const REMINDER_PRESETS: { offsetMin: number; label: string }[] = [
  { offsetMin: 48 * 60, label: 'За 2 суток' },
  { offsetMin: 24 * 60, label: 'За сутки' },
  { offsetMin: 3 * 60, label: 'За 3 часа' },
  { offsetMin: 2 * 60, label: 'За 2 часа' },
  { offsetMin: 60, label: 'За 1 час' },
];

export const REMINDER_CHANNELS: { id: ChannelId; title: string }[] = [
  { id: 'sms', title: 'SMS' },
  { id: 'telegram', title: 'Telegram' },
  { id: 'whatsapp', title: 'WhatsApp' },
];

const VALID_CHANNELS = new Set<ChannelId>(['sms', 'whatsapp', 'telegram', 'viber', 'other']);

export const DEFAULT_TEMPLATE =
  'Здравствуйте, {имя}! Напоминаем о записи {дата} в {время}. Услуга: {услуга}.{цена_блок} {подготовка_блок} Если нужно перенести, напишите, пожалуйста.';

/** Короткое сообщение клиенту по конкретной записи (кнопка «Написать»). */
export const SHORT_TEMPLATE = 'Здравствуйте, {имя}! Пишу по поводу записи {дата} в {время}. Услуга: {услуга}.';

/** Сообщение клиенту, у которого нет предстоящей записи. */
export const GREETING_TEMPLATE = 'Здравствуйте, {имя}!';

/** Сколько дней вперёд планируются уведомления и показывается список записей. */
export const HORIZON_DAYS = 60;

export const DEFAULT_SETTINGS: Settings = {
  onboardingDone: false,
  calendarId: null,
  reminderRules: [
    { id: 'day', offsetMin: 24 * 60, kind: 'client', enabled: true },
    { id: 'hour', offsetMin: 60, kind: 'master', enabled: true },
  ],
  quietHours: { enabled: true, from: '22:00', to: '08:00' },
  template: DEFAULT_TEMPLATE,
  countryCode: '+7',
  currency: DEFAULT_CURRENCY,
  defaultChannel: 'whatsapp',
  workStart: '09:00',
  workEnd: '21:00',
  slotStepMin: 30,
  channels: { sms: true, whatsapp: true, telegram: true, viber: true, other: true },
  importMemory: { personNames: [], includedTitles: [], ignoredTitles: [] },
  lastBackupAt: 0,
};

/** Объединяет сохранённые настройки с значениями по умолчанию (в т.ч. после обновления приложения). */
export function mergeSettings(saved: Partial<Settings> | null | undefined): Settings {
  const base: Settings = {
    ...DEFAULT_SETTINGS,
    reminderRules: DEFAULT_SETTINGS.reminderRules.map((r) => ({ ...r })),
    quietHours: { ...DEFAULT_SETTINGS.quietHours },
    channels: { ...DEFAULT_SETTINGS.channels },
    importMemory: { personNames: [], includedTitles: [], ignoredTitles: [] },
  };
  if (!saved) return base;
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
  return {
    ...base,
    ...saved,
    currency: isCurrencyCode(saved.currency) ? saved.currency : base.currency,
    defaultChannel:
      typeof saved.defaultChannel === 'string' && VALID_CHANNELS.has(saved.defaultChannel as ChannelId)
        ? (saved.defaultChannel as ChannelId)
        : base.defaultChannel,
    reminderRules: Array.isArray(saved.reminderRules) ? saved.reminderRules : base.reminderRules,
    quietHours: { ...base.quietHours, ...(saved.quietHours ?? {}) },
    channels: { ...base.channels, ...(saved.channels ?? {}) },
    importMemory: {
      personNames: strings(saved.importMemory?.personNames),
      includedTitles: strings(saved.importMemory?.includedTitles),
      ignoredTitles: strings(saved.importMemory?.ignoredTitles),
    },
  };
}
