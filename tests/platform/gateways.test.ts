/** Платформенные реализации: проверяется, что именно уходит в нативные библиотеки. */
import * as Calendar from 'expo-calendar/legacy';
import * as Clipboard from 'expo-clipboard';
import * as Notifications from 'expo-notifications';
import * as SMS from 'expo-sms';
import { Linking } from 'react-native';

import { expoCalendar, toDomainEvent } from '../../src/platform/calendar';
import { messenger } from '../../src/platform/device';
import { expoNotifications } from '../../src/platform/notifications';

jest.mock('expo-calendar/legacy', () => ({
  EntityTypes: { EVENT: 'event' },
  getEventsAsync: jest.fn(),
  getEventAsync: jest.fn(),
  createEventAsync: jest.fn(async () => '42'),
  updateEventAsync: jest.fn(),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(), getStringAsync: jest.fn() }));
jest.mock('expo-contacts/legacy', () => ({}));
jest.mock('expo-sms', () => ({ isAvailableAsync: jest.fn(async () => true), sendSMSAsync: jest.fn() }));
jest.mock('expo-notifications', () => ({
  SchedulableTriggerInputTypes: { DATE: 'date' },
  AndroidImportance: { HIGH: 4 },
  setNotificationChannelAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn(),
}));

const calendar = Calendar as jest.Mocked<typeof Calendar>;

const raw = (patch: Record<string, unknown> = {}) =>
  ({
    id: '7', calendarId: '3', title: 'Анна — Маникюр', notes: 'заметка', allDay: false,
    startDate: '2026-11-28T11:00:00.000Z', endDate: '2026-11-28T12:00:00.000Z',
    location: 'Салон', alarms: [{ relativeOffset: -15 }], recurrenceRule: null,
    timeZone: 'Europe/Moscow', availability: 'busy', status: 'confirmed', ...patch,
  }) as unknown as Calendar.Event;

describe('календарь', () => {
  beforeEach(() => jest.clearAllMocks());

  it('переводит событие системы в событие приложения', () => {
    expect(toDomainEvent(raw())).toMatchObject({
      id: '7', start: new Date('2026-11-28T11:00:00.000Z'), recurring: false, cancelled: false,
    });
    expect(toDomainEvent(raw({ recurrenceRule: { frequency: 'weekly' } }))!.recurring).toBe(true);
    expect(toDomainEvent(raw({ status: 'canceled' }))!.cancelled).toBe(true);
    expect(toDomainEvent(raw({ startDate: '' }))).toBeNull();
  });

  it('расширяет запрос (особенность Android) и отбирает пересечения', async () => {
    calendar.getEventsAsync.mockResolvedValue([
      raw(),
      raw({ id: '8', startDate: '2026-11-30T11:00:00.000Z', endDate: '2026-11-30T12:00:00.000Z' }),
    ]);
    const from = new Date('2026-11-28T11:30:00.000Z');
    const to = new Date('2026-11-29T00:00:00.000Z');
    expect((await expoCalendar.getEvents('3', from, to)).map((e) => e.id)).toEqual(['7']);
    const [, queryFrom, queryTo] = calendar.getEventsAsync.mock.calls[0]!;
    expect(queryFrom.getTime()).toBeLessThan(from.getTime());
    expect(queryTo.getTime()).toBeGreaterThan(to.getTime());
  });

  it('при изменении сохраняет место, напоминания календаря и часовой пояс', async () => {
    calendar.getEventAsync.mockResolvedValue(raw());
    await expoCalendar.updateEvent('7', { title: 'Новое' });
    expect(calendar.updateEventAsync).toHaveBeenCalledWith(
      '7',
      expect.objectContaining({
        title: 'Новое', notes: 'заметка', location: 'Салон', alarms: [{ relativeOffset: -15 }],
        startDate: '2026-11-28T11:00:00.000Z',
      }),
    );
  });

  it('удалённое событие — null, прочие ошибки пробрасываются', async () => {
    calendar.getEventAsync.mockRejectedValueOnce(new Error('Event with id 7 could not be found'));
    expect(await expoCalendar.getEvent('7')).toBeNull();
    calendar.getEventAsync.mockRejectedValueOnce(new Error('CALENDAR permission is required'));
    await expect(expoCalendar.getEvent('7')).rejects.toThrow('permission');
  });
});

describe('уведомления', () => {
  it('планируются на точную дату с подписью', async () => {
    const fireAt = new Date(2026, 10, 28, 13);
    await expoNotifications.schedule({
      id: 'zapis:7:hour', fireAt, title: 'Т', body: 'Б', signature: 'abc', data: { kind: 'master', eventKey: '7' },
    });
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: 'zapis:7:hour',
        content: expect.objectContaining({
          data: { kind: 'master', eventKey: '7', signature: 'abc', fireAt: fireAt.getTime() },
        }),
        trigger: expect.objectContaining({ type: 'date', date: fireAt }),
      }),
    );
  });

  it('чужие уведомления не учитываются', async () => {
    (Notifications.getAllScheduledNotificationsAsync as jest.Mock).mockResolvedValue([
      { identifier: 'zapis:1:day', content: { data: { signature: 's', fireAt: 5, eventKey: '1' } } },
      { identifier: 'other', content: { data: {} } },
    ]);
    expect(await expoNotifications.getScheduled()).toEqual([
      { id: 'zapis:1:day', signature: 's', fireAt: 5, eventKey: '1' },
    ]);
  });
});

describe('мессенджеры', () => {
  beforeEach(() => jest.clearAllMocks());

  it('открывает ссылку и копирует текст, если мессенджер может его не подставить', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await messenger.open({ type: 'url', url: 'viber://forward?text=a', copyText: 'a' });
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('a');
    expect(open).toHaveBeenCalledWith('viber://forward?text=a');
  });

  it('объясняет, что мессенджер не открылся', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no activity'));
    await expect(messenger.open({ type: 'url', url: 'viber://x', copyText: null })).rejects.toThrow('Не удалось открыть');
  });

  it('SMS открывает системные сообщения', async () => {
    await messenger.open({ type: 'sms', phone: '+79123456789', text: 'Привет' });
    expect(SMS.sendSMSAsync).toHaveBeenCalledWith(['+79123456789'], 'Привет');
  });
});
