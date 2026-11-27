/** Перенос данных глазами мастера: настоящие экраны, поддельные файлы и ссылки. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert, type AlertButton } from 'react-native';

import { AppRoot } from '../../src/ui/AppRoot';
import { createWorld, type TestWorld } from '../helpers/fakes';

let alerts: string[] = [];

beforeEach(() => {
  alerts = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
    alerts.push(`${title}: ${message ?? ''}`);
    const list = (buttons ?? []) as AlertButton[];
    list[list.length - 1]?.onPress?.();
  });
});

afterEach(() => jest.restoreAllMocks());

async function open(world: TestWorld) {
  await render(<AppRoot services={world.services} initialSettings={await world.store.getSettings()} />);
}

const press = async (testID: string) => fireEvent.press(await screen.findByTestId(testID));
const type = async (testID: string, value: string) => fireEvent.changeText(await screen.findByTestId(testID), value);
const openSettings = async () => fireEvent.press(await screen.findByText('Настройки'));

const ICS = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT', 'UID:1', 'SUMMARY:Мария маникюр 89990005005', 'DTSTART:20261201T110000', 'DTEND:20261201T120000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:2', 'SUMMARY:Пробежка', 'DTSTART:20261202T080000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:3', 'SUMMARY:Обед', 'DTSTART:20261202T130000', 'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe('перенос на первом запуске', () => {
  it('вставить список → увидеть количество → добавить → начать работу', async () => {
    const world = await createWorld({ onboarded: false, seed: false });
    await open(world);

    // Единственный календарь отмечен сам — переход доступен сразу.
    await screen.findByTestId('calendar-cal');
    await waitFor(() => expect(screen.getByTestId('finish-onboarding').props.accessibilityState.disabled).toBe(false));
    await press('transfer-list');
    await type('import-text', 'Клиенты:\nАнна 89990001122\nМария, +7 999 000-33-44, маникюр\nОльга 89990005566');

    expect(await screen.findByText('Найдено клиентов: 3')).toBeTruthy();
    expect(screen.getByText('Новых 3, дополнятся 0, уже есть 0')).toBeTruthy();
    expect(screen.getByTestId('list-skipped')).toBeTruthy();
    await press('import-text-confirm');

    expect(await screen.findByText('Готово: добавлено 3, дополнено 0. Не разобрано строк: 1.')).toBeTruthy();
    expect((await world.store.listClients()).map((c) => c.name)).toEqual(['Анна', 'Мария', 'Ольга']);
    expect((await world.store.getSettings()).onboardingDone).toBe(false);
    expect(alerts).toEqual([]);
  });

  it('восстановление из копии доступно до начала работы, настройки из копии не теряются', async () => {
    const source = await createWorld();
    await source.store.saveSettings({ ...(await source.store.getSettings()), template: 'Мой шаблон {имя}' });
    const world = await createWorld({ onboarded: false, seed: false });
    world.files.pick = { name: 'b.json', text: (await source.services.backup.export()).content };
    await open(world);

    await screen.findByTestId('calendar-cal');
    await waitFor(() => expect(screen.getByTestId('transfer-backup').props.accessibilityState.disabled).toBe(false));
    await press('transfer-backup');
    await press('backup-import');
    expect(await screen.findByTestId('backup-summary')).toBeTruthy();
    await press('backup-restore-confirm');
    expect(await screen.findByTestId('backup-result')).toBeTruthy();
    expect(await world.store.listClients()).toHaveLength(1);
    expect((await world.store.getSettings()).template).toBe('Мой шаблон {имя}');
  });
});

describe('перенос из настроек', () => {
  it('ссылка не читается напрямую → скачать и выбрать файл → отметить спорное → добавить', async () => {
    const world = await createWorld();
    world.files.pick = { name: 'basic.ics', text: ICS };
    await open(world);

    await openSettings();
    await press('transfer-calendar');
    await type('import-url', 'webcal://calendar.example.com/private/basic.ics');
    await press('import-url-load');
    expect(await screen.findByTestId('import-blocked')).toBeTruthy();
    expect(world.files.fetched).toEqual(['https://calendar.example.com/private/basic.ics']);
    await press('import-open-link');
    await waitFor(() => expect(world.files.opened).toHaveLength(1));
    await press('import-blocked-file');

    expect(await screen.findByText('Будет добавлено записей: 1')).toBeTruthy();
    await fireEvent(screen.getByTestId('group-пробежка'), 'valueChange', true);
    expect(await screen.findByText('Будет добавлено записей: 2')).toBeTruthy();
    await press('import-calendar-confirm');

    expect(await screen.findByText('Готово: новых записей — 2, новых клиентов — 2.')).toBeTruthy();
    expect(world.calendar.events.size).toBe(2);
    await waitFor(() => expect(world.notifications.list().length).toBeGreaterThan(0));
    expect(alerts).toEqual([]);
  });

  it('ссылка читается напрямую', async () => {
    const world = await createWorld();
    world.files.links.set('https://example.com/a.ics', ICS);
    await open(world);
    await openSettings();
    await press('transfer-calendar');
    await type('import-url', 'https://example.com/a.ics');
    await press('import-url-load');
    expect(await screen.findByTestId('calendar-preview')).toBeTruthy();
    expect(screen.queryByTestId('import-blocked')).toBeNull();
  });

  const openCalendar = async (world: TestWorld) => {
    await open(world);
    await openSettings();
    await press('transfer-calendar');
  };

  it('закрытая ссылка: сразу видны выбор файла и поле для вставки; вставленные события добавляются', async () => {
    const world = await createWorld();
    await openCalendar(world);
    await type('import-url', 'webcal://calendar.example.com/private/basic.ics');
    await press('import-url-load');

    expect(await screen.findByText('Ссылку прочитать не получилось')).toBeTruthy();
    expect(screen.getByText('Загрузите файл .ics или вставьте данные:')).toBeTruthy();
    expect(screen.getByTestId('import-blocked-file')).toBeTruthy();
    expect(screen.getByTestId('import-open-link')).toBeTruthy();
    // Кнопка выбора файла одна, чтобы не гадать, какую нажимать.
    expect(screen.queryByTestId('import-ics-file')).toBeNull();

    // Фрагмент без обёртки VCALENDAR.
    await type('import-paste-text', ICS.split('\r\n').slice(1, -1).join('\n'));
    await press('import-paste-run');
    expect(await screen.findByText('Будет добавлено записей: 1')).toBeTruthy();
    expect(screen.queryByTestId('import-blocked')).toBeNull();
    await press('import-calendar-confirm');
    expect(await screen.findByTestId('import-result')).toBeTruthy();
    expect(world.calendar.events.size).toBe(1);
    expect(alerts).toEqual([]);
  });

  it.each([
    ['вместо календаря открылась страница входа', 'https://example.com/a.ics', 'не файл календаря'],
    ['это вообще не ссылка', 'мой календарь', 'Вставьте ссылку на календарь'],
  ])('%s: объяснение на экране и другие способы, без всплывающих окон', async (_case, address, text) => {
    const world = await createWorld();
    world.files.links.set('https://example.com/a.ics', '<html>Войдите</html>');
    await openCalendar(world);
    await type('import-url', address);
    await press('import-url-load');
    expect(await screen.findByText(new RegExp(text))).toBeTruthy();
    expect(screen.getByTestId('import-blocked-file')).toBeTruthy();
    expect(screen.getByTestId('import-paste-text')).toBeTruthy();
    expect(screen.queryByTestId('import-open-link')).toBeNull();
    expect(alerts).toEqual([]);
  });

  it('неподходящий файл объясняется там же', async () => {
    const world = await createWorld();
    world.files.pick = { name: 'photo.txt', text: 'просто текст' };
    await openCalendar(world);
    await press('import-ics-file');
    expect(await screen.findByText('Файл не прочитался')).toBeTruthy();
    expect(screen.getByTestId('import-paste-text')).toBeTruthy();
  });

  it('«Вставить данные»: список клиентов предлагается открыть на своей вкладке вместе с текстом', async () => {
    const world = await createWorld();
    world.clipboardText.value = 'Мария 89990005005\nОльга 89990006006';
    await openCalendar(world);
    await press('import-paste-open');
    await press('import-paste-clipboard');
    await screen.findByTestId('import-paste-list');
    await fireEvent.press(screen.getByText('Открыть как список'));
    expect(await screen.findByText('Найдено клиентов: 2')).toBeTruthy();
  });

  it('календарь, вставленный в список, открывается как календарь', async () => {
    const world = await createWorld();
    await openCalendar(world);
    await press('segment-list');
    await type('import-text', ICS);
    await screen.findByTestId('list-is-calendar');
    await fireEvent.press(screen.getByText('Открыть как календарь'));
    expect(await screen.findByText('Будет добавлено записей: 1')).toBeTruthy();
  });

  it('список: неполный номер и общий номер названы прямо в предпросмотре', async () => {
    const world = await createWorld({ seed: false });
    await openCalendar(world);
    await press('segment-list');
    await type('import-text', 'Анна 89990001122\nКатя 89990001122\nВера 8 999 111 22 1');
    expect(await screen.findByText(/Вера 8 999 111 22 1 — номер неполный/)).toBeTruthy();
    expect(screen.getByText(/Анна и Катя: \+7 999 000-11-22/)).toBeTruthy();
  });

  it('резервная копия сохраняется одним нажатием и отмечается', async () => {
    const world = await createWorld();
    await open(world);
    await openSettings();
    await press('backup-export');
    expect(await screen.findByTestId('backup-result')).toBeTruthy();
    expect(world.files.saved).toHaveLength(1);
    expect(JSON.parse(world.files.saved[0]!.text).clients).toHaveLength(1);
    expect((await world.store.getSettings()).lastBackupAt).toBe(world.clock.now.getTime());
  });

  it('сохранение настроек после восстановления не возвращает старые значения', async () => {
    const source = await createWorld();
    await source.store.saveSettings({ ...(await source.store.getSettings()), template: 'Из копии {имя}' });
    const world = await createWorld({ seed: false });
    world.files.pick = { name: 'b.json', text: (await source.services.backup.export()).content };
    await open(world);

    await openSettings();
    await press('backup-import');
    await press('backup-restore-confirm');
    await screen.findByTestId('backup-result');
    await waitFor(() => expect(screen.getByTestId('template').props.value).toBe('Из копии {имя}'));
    await press('save-settings');
    await screen.findByText('Настройки сохранены, напоминания пересчитаны.');
    expect((await world.store.getSettings()).template).toBe('Из копии {имя}');
  });

  it('из пустого списка клиентов — сразу к переносу', async () => {
    const world = await createWorld({ seed: false });
    await open(world);
    await fireEvent.press(await screen.findByText('Клиенты'));
    await press('clients-import');
    expect(await screen.findByTestId('import-text')).toBeTruthy();
  });
});
