/** Настоящие экраны и навигация поверх поддельного телефона. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert, type AlertButton } from 'react-native';

import { AppRoot } from '../../src/ui/AppRoot';
import { routeForNotification, type PendingRoute } from '../../src/ui/navigation';
import { createWorld, type TestWorld } from '../helpers/fakes';

const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute);

let alerts: string[] = [];

beforeEach(() => {
  alerts = [];
  // Диалоги подтверждения принимаются автоматически (последняя кнопка).
  jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
    alerts.push(`${title}: ${message ?? ''}`);
    const list = (buttons ?? []) as AlertButton[];
    list[list.length - 1]?.onPress?.();
  });
});

afterEach(() => jest.restoreAllMocks());

async function open(world: TestWorld, pendingRoute: PendingRoute | null = null) {
  await render(
    <AppRoot
      services={world.services}
      initialSettings={await world.store.getSettings()}
      pendingRoute={pendingRoute}
    />,
  );
}

const press = async (testID: string) => fireEvent.press(await screen.findByTestId(testID));
const type = async (testID: string, value: string) => fireEvent.changeText(await screen.findByTestId(testID), value);

async function worldWithAppointment() {
  const world = await createWorld();
  const key = await world.services.appointments.create({ clientId: 'c1', serviceId: 's1', start: at(27, 14) });
  return { ...world, key };
}

describe('онбординг', () => {
  it('разрешения → выбор календаря → календарь записей', async () => {
    const world = await createWorld({ onboarded: false, seed: false });
    world.calendar.permission = 'undetermined';
    await open(world);

    await press('grant-calendar');
    await press('calendar-cal');
    await press('finish-onboarding');

    expect(await screen.findByTestId('calendar-screen')).toBeTruthy();
    expect(await world.store.getSettings()).toMatchObject({ calendarId: 'cal', onboardingDone: true });
  });
});

describe('создание записи', () => {
  it('на одном экране: клиент, услуга, время', async () => {
    const world = await createWorld();
    await open(world);

    await press('new-appointment');
    await press('pick-client-c1');
    await press('service-s1');
    await press('slot-14:00');
    await press('save-appointment');

    expect(await screen.findByTestId('appointment-screen')).toBeTruthy();
    const [event] = [...world.calendar.events.values()];
    expect(event).toMatchObject({ title: 'Анна — Маникюр', start: at(27, 14), end: at(27, 15) });
    await waitFor(() => expect(world.notifications.list().length).toBeGreaterThan(0));
    expect(alerts).toEqual([]);
  });

  it('добавляет нового клиента, не уходя с экрана', async () => {
    const world = await createWorld();
    await open(world);

    await press('new-appointment');
    await press('quick-new-client');
    await type('quick-name', 'Мария');
    await type('quick-phone', '8 999 000-11-22');
    await press('quick-save');
    expect(await screen.findByText('+7 999 000-11-22')).toBeTruthy();
    await press('service-s2');
    await type('time-input', '16:15');
    await press('save-appointment');

    await screen.findByTestId('appointment-screen');
    expect([...world.calendar.events.values()][0]).toMatchObject({
      title: 'Мария — Стрижка',
      start: at(27, 16, 15),
      end: at(27, 17, 45),
    });
  });

  it('показывает занятые слоты и предупреждает о пересечении', async () => {
    const world = await worldWithAppointment();
    await open(world);

    await press('new-appointment');
    await press('pick-client-c1');
    await press('service-s1');
    expect(await screen.findAllByText('занято')).toHaveLength(3); // 13:30, 14:00, 14:30
    await press('slot-14:30');
    await press('save-appointment');

    await waitFor(() => expect(world.calendar.events.size).toBe(2));
    expect(alerts[0]).toContain('Это время занято');
  });

  it('без клиента не сохраняет и объясняет причину', async () => {
    const world = await createWorld();
    await open(world);
    await press('new-appointment');
    await press('save-appointment');
    await waitFor(() => expect(alerts).toEqual(['Ошибка: Выберите клиента.']));
    expect(world.calendar.events.size).toBe(0);
  });
});

describe('карточка записи и отправка', () => {
  it('предпросмотр → правка → канал → «Отправлено» только вручную', async () => {
    const world = await worldWithAppointment();
    const template = (await world.store.getSettings()).template;
    await open(world);

    await press(`event-${world.key}`);
    await press('remind');
    const field = await screen.findByTestId('message-text');
    await waitFor(() => expect(field.props.value).toContain('Напоминаем о записи 27 ноября в 14:00'));
    expect(field.props.value).toContain('Стоимость: 1 500 ₽. Не забудьте: снимите старое покрытие.');

    await type('message-text', 'Анна, ждём вас!');
    await press('channel-whatsapp');

    await waitFor(() => expect(world.opened).toHaveLength(1));
    expect(world.opened[0]).toMatchObject({
      url: `https://wa.me/79123456789?text=${encodeURIComponent('Анна, ждём вас!')}`,
    });
    // Открытие мессенджера ничего не отмечает, правка не меняет шаблон.
    expect((await world.services.agenda.find(world.key))!.sent).toBe(false);
    expect((await world.store.getSettings()).template).toBe(template);

    await press('mark-sent');
    await waitFor(async () => expect((await world.services.agenda.find(world.key))!.sent).toBe(true));
    expect(await screen.findByText('Напоминание уже отмечено отправленным')).toBeTruthy();
  });

  it('«Написать» открывает короткое сообщение, SMS получает номер и текст', async () => {
    const world = await worldWithAppointment();
    await open(world);
    await press(`event-${world.key}`);
    await press('write');
    const field = await screen.findByTestId('message-text');
    await waitFor(() => expect(field.props.value).toContain('Пишу по поводу записи'));
    await press('channel-sms');
    await waitFor(() => expect(world.opened[0]).toMatchObject({ type: 'sms', phone: '+79123456789' }));
  });

  it('позвонить, сменить услугу, отменить запись', async () => {
    const world = await worldWithAppointment();
    await open(world);
    await press(`event-${world.key}`);

    await press('call');
    await waitFor(() => expect(world.calls).toEqual(['+79123456789']));

    await press('change-service-s2');
    await waitFor(() => expect(world.calendar.events.get(world.key)!.title).toBe('Анна — Стрижка'));
    expect(world.calendar.events.get(world.key)!.end).toEqual(at(27, 15, 30));

    await press('cancel-appointment');
    await waitFor(() => expect(world.calendar.events.size).toBe(0));
  });

  it('привязывает событие, созданное в календаре', async () => {
    const world = await createWorld();
    const id = await world.calendar.createEvent('cal', { title: 'Аня', notes: '', start: at(27, 12), end: at(27, 13) });
    await open(world);
    await press(`event-${id}`);
    await press('link');
    await press('pick-client-c1');
    await press('service-s1');
    await press('save-appointment');
    await waitFor(() => expect(world.calendar.events.get(id)!.title).toBe('Анна — Маникюр'));
  });
});

describe('добавление клиента', () => {
  const openForm = async (world: TestWorld) => {
    await open(world, { screen: 'AddClient', params: undefined });
    await screen.findByTestId('add-client-screen');
  };

  it('из буфера обмена', async () => {
    const world = await createWorld({ seed: false });
    world.clipboardText.value = 'Мария Иванова, тел. 8 999 000-11-22, @maria_iv';
    await openForm(world);
    await press('from-clipboard');
    await waitFor(() => expect(screen.getByTestId('client-name').props.value).toBe('Мария Иванова'));
    expect(screen.getByTestId('client-phone').props.value).toBe('+79990001122');
    expect(screen.getByTestId('client-telegram').props.value).toBe('maria_iv');
    await press('save-client');
    expect(await screen.findByTestId('client-screen')).toBeTruthy();
    expect(await world.store.listClients()).toMatchObject([{ name: 'Мария Иванова', phone: '+79990001122' }]);
  });

  it('из контактов телефона', async () => {
    const world = await createWorld({ seed: false });
    world.picked.value = { name: 'Ольга', phones: ['8 (912) 000-00-01', '+7 912 000-00-02'] };
    await openForm(world);
    await press('from-contacts');
    await waitFor(() => expect(screen.getByTestId('client-name').props.value).toBe('Ольга'));
    expect(screen.getByTestId('client-phone').props.value).toBe('+79120000001');
    await fireEvent.press(screen.getByText('+7 912 000-00-02'));
    expect(screen.getByTestId('client-phone').props.value).toBe('+79120000002');
  });

  it('из «Поделиться»', async () => {
    const world = await createWorld({ seed: false });
    await open(world, {
      screen: 'AddClient',
      params: { draft: { name: 'Света', phone: '+79990001122', telegram: '', phones: ['+79990001122'] }, receivedAt: 1 },
    });
    await waitFor(() => expect(screen.getByTestId('client-name').props.value).toBe('Света'));
    expect(screen.getByTestId('client-phone').props.value).toBe('+79990001122');
  });

  it('«Поделиться» поверх изменения клиента создаёт нового, а не перезаписывает', async () => {
    const world = await createWorld();
    const services = world.services;
    const settings = await world.store.getSettings();
    const app = (pendingRoute: PendingRoute | null) => (
      <AppRoot services={services} initialSettings={settings} pendingRoute={pendingRoute} />
    );
    const view = await render(app({ screen: 'AddClient', params: { clientId: 'c1' } }));
    await waitFor(() => expect(screen.getByTestId('client-name').props.value).toBe('Анна'));

    await view.rerender(
      app({
        screen: 'AddClient',
        params: { draft: { name: 'Света', phone: '+79990001122', telegram: '', phones: [] }, receivedAt: 2 },
      }),
    );
    await waitFor(() => expect(screen.getByTestId('client-name').props.value).toBe('Света'));
    await press('save-client');
    await waitFor(async () => expect(await world.store.listClients()).toHaveLength(2));
    expect((await world.store.getClient('c1'))!.name).toBe('Анна');
  });

  it('вручную, с проверкой номера', async () => {
    const world = await createWorld({ seed: false });
    await openForm(world);
    await press('manual');
    await type('client-name', 'Ира');
    await type('client-phone', '123');
    await press('save-client');
    await waitFor(() => expect(alerts[0]).toContain('Номер телефона не распознан'));
    await type('client-phone', '9123456789');
    await press('save-client');
    await waitFor(async () => expect(await world.store.listClients()).toMatchObject([{ phone: '+79123456789' }]));
  });
});

describe('уведомления', () => {
  it('напоминание клиенту ведёт на экран отправки, напоминание мастеру — в запись', () => {
    expect(routeForNotification({ kind: 'client', eventKey: '5' })).toEqual({
      screen: 'Send',
      params: { eventKey: '5', type: 'client_reminder' },
    });
    expect(routeForNotification({ kind: 'master', eventKey: '5' })).toEqual({
      screen: 'Appointment',
      params: { eventKey: '5' },
    });
    expect(routeForNotification({ kind: 'refill', eventKey: '' })).toBeNull();
    expect(routeForNotification(undefined)).toBeNull();
  });

  it('нажатие открывает экран отправки', async () => {
    const world = await worldWithAppointment();
    await open(world, routeForNotification({ kind: 'client', eventKey: world.key }));
    expect(await screen.findByTestId('send-screen')).toBeTruthy();
  });

  it('отменённая запись открывается с понятным пояснением', async () => {
    const world = await createWorld();
    await open(world, routeForNotification({ kind: 'master', eventKey: '404' }));
    expect(await screen.findByTestId('appointment-missing')).toBeTruthy();
  });
});

describe('услуги и настройки', () => {
  it('добавляет услугу без цены', async () => {
    const world = await createWorld({ seed: false });
    await open(world);
    await fireEvent.press(await screen.findByText('Услуги'));
    await press('add-service');
    await type('service-name', 'Брови');
    await type('service-duration', '30');
    await press('save-service');
    await waitFor(async () =>
      expect(await world.store.listServices()).toMatchObject([{ name: 'Брови', durationMin: 30, price: null }]),
    );
  });

  it('сохраняет шаблон и тихие часы', async () => {
    const world = await createWorld();
    await open(world);
    await fireEvent.press(await screen.findByText('Настройки'));
    await type('template', '{имя}: {дата} {время}{цена_блок}');
    expect(screen.getByTestId('template-preview')).toHaveTextContent('Анна: 28 ноября 14:30 Стоимость: 2 500 ₽.');
    await type('quiet-from', '21:00');
    await press('save-settings');
    await waitFor(async () =>
      expect(await world.store.getSettings()).toMatchObject({
        template: '{имя}: {дата} {время}{цена_блок}',
        quietHours: { from: '21:00' },
        calendarId: 'cal',
      }),
    );
  });

  it('показывает «О приложении» (AK Studio, Тимур Какабадзе) и сохраняет валюту по умолчанию', async () => {
    const world = await createWorld();
    await open(world);
    await fireEvent.press(await screen.findByText('Настройки'));
    expect(await screen.findByTestId('about-card')).toBeTruthy();
    expect(screen.getByText(/AK Studio/)).toBeTruthy();
    expect(screen.getByText(/Тимур Какабадзе/)).toBeTruthy();
    expect(screen.getByText(/\+995593169580/)).toBeTruthy();

    await press('settings-currency-GEL');
    expect(screen.getByTestId('template-preview')).toHaveTextContent(/Стоимость: 2 500 ₾\./);
    await press('default-channel-telegram');
    await press('save-settings');
    await waitFor(async () =>
      expect(await world.store.getSettings()).toMatchObject({ currency: 'GEL', defaultChannel: 'telegram' }),
    );
  });

  it('закрепляет кнопку сохранения на экране создания клиента и удаляет запись (неявка)', async () => {
    const world = await worldWithAppointment();
    await open(world, { screen: 'AddClient', params: undefined });
    await screen.findByTestId('add-client-screen');
    expect(screen.getByTestId('screen-footer')).toBeTruthy();
    expect(screen.getByTestId('save-client')).toBeTruthy();

    const world2 = await worldWithAppointment();
    await open(world2);
    await press(`event-${world2.key}`);
    await press('delete-appointment');
    await waitFor(async () => {
      expect(world2.calendar.events.size).toBe(0);
      expect(await world2.store.listAppointments('cal')).toEqual([]);
    });
  });
});
