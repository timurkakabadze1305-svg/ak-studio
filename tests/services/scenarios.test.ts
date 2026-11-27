/** Сквозные сценарии: настоящий SQLite, поддельный календарь и уведомления. */
import { migrate, SCHEMA_VERSION } from '../../src/data/migrations';
import { Store } from '../../src/data/store';
import { parseMetadata } from '../../src/domain/metadata';
import { readSharedContact, toFileUri } from '../../src/services/shared';
import { buildSettings, toRuleForm } from '../../src/services/settingsForm';
import { buildClient, buildService } from '../../src/services/validation';
import { ANNA, createWorld, HAIRCUT, MANICURE, memoryDriver } from '../helpers/fakes';

const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute);

async function withAppointment(start = at(29, 14)) {
  const world = await createWorld();
  const key = await world.services.appointments.create({ clientId: 'c1', serviceId: 's1', start });
  await world.services.sync.sync();
  return { ...world, key };
}

describe('создание записи', () => {
  it('создаёт событие «Имя — услуга» с длительностью услуги и меткой', async () => {
    const { calendar, store, key } = await withAppointment();
    const event = calendar.events.get(key)!;
    expect(event.title).toBe('Анна — Маникюр');
    expect(event.start).toEqual(at(29, 14));
    expect(event.end).toEqual(at(29, 15));
    expect(parseMetadata(event.notes)).toMatchObject({ clientId: 'c1', serviceId: 's1' });
    const [row] = await store.listAppointments('cal');
    expect(row).toMatchObject({ eventId: key, clientId: 'c1', serviceId: 's1', status: 'scheduled' });
    // Время в базе приложения не хранится.
    expect(Object.keys(row!)).toEqual(['uid', 'eventId', 'occurrence', 'calendarId', 'clientId', 'serviceId', 'status']);
  });

  it('планирует уведомления за сутки и за час', async () => {
    const { notifications, key } = await withAppointment();
    expect(notifications.list().map((n) => [n.fireAt, n.data])).toEqual([
      [at(28, 14), { kind: 'client', eventKey: key }],
      [at(29, 13), { kind: 'master', eventKey: key }],
    ]);
  });

  it('объясняет, почему нельзя создать запись', async () => {
    const { services, calendar } = await createWorld();
    calendar.permission = 'denied';
    await expect(services.appointments.create({ clientId: 'c1', serviceId: 's1', start: at(29, 14) })).rejects.toThrow(
      'Нет доступа к календарю',
    );
    calendar.permission = 'granted';
    calendar.calendars[0]!.writable = false;
    await expect(services.appointments.create({ clientId: 'c1', serviceId: 's1', start: at(29, 14) })).rejects.toThrow(
      'только для чтения',
    );
    expect(calendar.events.size).toBe(0);
  });
});

describe('изменения в календаре', () => {
  it('перенос обновляет напоминания и текст сообщения', async () => {
    const world = await withAppointment();
    world.calendar.move(world.key, at(30, 16, 30));
    await world.services.sync.sync();
    expect(world.notifications.list().map((n) => n.fireAt)).toEqual([at(29, 16, 30), at(30, 15, 30)]);
    const message = await world.services.messages.compose({ eventKey: world.key, type: 'client_reminder' });
    expect(message.text).toContain('30 ноября в 16:30');
  });

  it('удаление события отменяет запись и уведомления, история остаётся', async () => {
    const world = await withAppointment();
    world.calendar.events.delete(world.key);
    await world.services.sync.sync();
    expect((await world.store.listAppointments('cal'))[0]!.status).toBe('cancelled');
    expect(world.notifications.list()).toEqual([]);
    const history = await world.services.appointments.history('c1');
    expect(history).toMatchObject([{ event: null, serviceName: 'Маникюр' }]);
  });

  it('перенос далеко за окно сверки не считается отменой', async () => {
    const world = await withAppointment();
    world.calendar.move(world.key, new Date(2029, 0, 10, 12));
    await world.services.sync.sync();
    expect((await world.store.listAppointments('cal'))[0]!.status).toBe('scheduled');
  });

  it('пропавший календарь не отменяет записи и не трогает уведомления', async () => {
    const world = await withAppointment();
    world.calendar.calendars = [];
    world.calendar.events.clear();
    expect(await world.services.sync.sync()).toMatchObject({ state: 'calendar_missing' });
    expect((await world.store.listAppointments('cal'))[0]!.status).toBe('scheduled');
    expect(world.notifications.list()).toHaveLength(2);
  });

  it('скрытый календарь не стирает напоминания', async () => {
    const world = await withAppointment();
    world.calendar.calendars[0]!.visible = false;
    world.calendar.events.clear();
    expect(await world.services.sync.sync()).toMatchObject({ state: 'calendar_hidden' });
    expect(world.notifications.list()).toHaveLength(2);
  });

  it('задержанное системой уведомление не отменяется, пока визит впереди', async () => {
    const world = await withAppointment();
    world.clock.now = at(28, 14, 10); // «за сутки» уже должно было прийти, но ещё в очереди
    await world.services.sync.sync();
    expect(world.notifications.list().map((n) => n.data.kind)).toEqual(['client', 'master']);
    // Спустя час с лишним ожидать доставки уже незачем.
    world.clock.now = at(28, 15, 30);
    await world.services.sync.sync();
    expect(world.notifications.list().map((n) => n.data.kind)).toEqual(['master']);
  });

  it('задержанное уведомление отменённого визита убирается', async () => {
    const world = await withAppointment();
    world.clock.now = at(28, 14, 10);
    world.calendar.events.delete(world.key);
    await world.services.sync.sync();
    expect(world.notifications.list()).toEqual([]);
  });

  it('сбой одного уведомления не мешает остальным и сообщается', async () => {
    const world = await createWorld();
    await world.services.appointments.create({ clientId: 'c1', serviceId: 's1', start: at(29, 14) });
    const schedule = world.notifications.schedule.bind(world.notifications);
    jest.spyOn(world.notifications, 'schedule').mockImplementation(async (n) => {
      if (n.data.kind === 'client') throw new Error('сбой системы');
      await schedule(n);
    });
    await expect(world.services.sync.sync()).rejects.toThrow('сбой системы');
    expect(world.notifications.list().map((n) => n.data.kind)).toEqual(['master']);
  });

  it('смена ID события восстанавливается по метке, отметка «Отправлено» сохраняется', async () => {
    const world = await withAppointment();
    await world.services.appointments.mark(world.key, 'client_reminder', true);
    const event = world.calendar.events.get(world.key)!;
    world.calendar.events.delete(world.key);
    world.calendar.events.set('999', { ...event, id: '999' });
    await world.services.sync.sync();
    expect(await world.store.listAppointments('cal')).toMatchObject([{ eventId: '999', status: 'scheduled' }]);
    expect((await world.services.agenda.find('999'))!.sent).toBe(true);
  });

  it('события на 60 дней видны, в том числе созданные прямо в календаре', async () => {
    const world = await createWorld();
    const far = new Date(2027, 0, 20, 12);
    await world.calendar.createEvent('cal', { title: 'Позвонить', notes: '', start: far, end: new Date(2027, 0, 20, 13) });
    const items = await world.services.agenda.list(at(27, 0), new Date(2027, 0, 26));
    expect(items.map((i) => [i.event.title, i.client])).toEqual([['Позвонить', null]]);
    await world.services.sync.sync();
    expect(world.notifications.list().every((n) => n.data.kind === 'master')).toBe(true);
  });

  it('повторная синхронизация ничего не перепланирует, параллельные не дублируют', async () => {
    const world = await withAppointment();
    world.notifications.operations.length = 0;
    await Promise.all([world.services.sync.sync(), world.services.sync.sync(), world.services.sync.sync()]);
    expect(world.notifications.operations).toEqual([]);
    expect(world.notifications.list()).toHaveLength(2);
  });

  it('без разрешения на уведомления синхронизация всё равно сверяет записи', async () => {
    const world = await createWorld();
    world.notifications.permission = 'denied';
    await world.services.appointments.create({ clientId: 'c1', serviceId: 's1', start: at(29, 14) });
    expect(await world.services.sync.sync()).toEqual({ state: 'ok', scheduled: 0, truncated: false });
  });
});

describe('изменение записи', () => {
  it('смена услуги меняет название и длительность', async () => {
    const world = await withAppointment();
    await world.services.appointments.update(world.key, { serviceId: 's2' });
    const event = world.calendar.events.get(world.key)!;
    expect(event.title).toBe('Анна — Стрижка');
    expect(event.end).toEqual(at(29, 15, 30));
    expect(parseMetadata(event.notes)!.serviceId).toBe('s2');
    expect((await world.store.listAppointments('cal'))[0]!.serviceId).toBe('s2');
  });

  it('перенос без смены услуги сохраняет длительность из календаря', async () => {
    const world = await withAppointment();
    world.calendar.events.get(world.key)!.end = at(29, 16);
    await world.services.appointments.update(world.key, { start: at(30, 10) });
    expect(world.calendar.events.get(world.key)!.end).toEqual(at(30, 12));
  });

  it('привязывает событие из календаря, сохраняя время и заметку', async () => {
    const world = await createWorld();
    const id = await world.calendar.createEvent('cal', { title: 'Аня', notes: 'френч', start: at(29, 9), end: at(29, 10) });
    await world.services.appointments.link(id, 'c1', 's1');
    const event = world.calendar.events.get(id)!;
    expect(event.title).toBe('Анна — Маникюр');
    expect(event.notes).toMatch(/^френч\n\n\[zapis client=c1 service=s1 id=\w+\]$/);
    expect(event.start).toEqual(at(29, 9));
  });

  it('отмена удаляет событие', async () => {
    const world = await withAppointment();
    await world.services.appointments.cancel(world.key);
    expect(world.calendar.events.size).toBe(0);
    expect((await world.store.listAppointments('cal'))[0]!.status).toBe('cancelled');
  });

  it('полное удаление записи (неявка) удаляет и событие, и запись из базы', async () => {
    const world = await withAppointment();
    await world.services.appointments.remove(world.key);
    expect(world.calendar.events.size).toBe(0);
    expect(await world.store.listAppointments('cal')).toEqual([]);
  });

  it('очистка прошедших записей удаляет только завершившиеся неповторяющиеся события', async () => {
    const world = await createWorld();
    const pastKey = await world.services.appointments.create({ clientId: 'c1', serviceId: 's1', start: at(25, 10) });
    const futureKey = await world.services.appointments.create({ clientId: 'c1', serviceId: 's1', start: at(29, 14) });
    const res = await world.services.appointments.clearPast();
    expect(res).toEqual({ eventsDeleted: 1, appointmentsDeleted: 1 });
    expect(world.calendar.events.has(pastKey)).toBe(false);
    expect(world.calendar.events.has(futureKey)).toBe(true);
    expect((await world.store.listAppointments('cal')).map((a) => a.eventId)).toEqual([futureKey]);
  });

  it('очистка дня удаляет записи только за выбранный день', async () => {
    const world = await createWorld();
    const day1a = await world.services.appointments.create({ clientId: 'c1', serviceId: 's1', start: at(29, 10) });
    const day1b = await world.services.appointments.create({ clientId: 'c1', serviceId: 's2', start: at(29, 14) });
    const day2 = await world.services.appointments.create({ clientId: 'c1', serviceId: 's1', start: at(30, 12) });
    const res = await world.services.appointments.clearDay(at(29, 0));
    expect(res).toEqual({ eventsDeleted: 2, appointmentsDeleted: 2 });
    expect(world.calendar.events.has(day1a)).toBe(false);
    expect(world.calendar.events.has(day1b)).toBe(false);
    expect(world.calendar.events.has(day2)).toBe(true);
    expect((await world.store.listAppointments('cal')).map((a) => a.eventId)).toEqual([day2]);
  });

  it('валюта записи и индивидуальные напоминания сохраняются и используются', async () => {
    const world = await createWorld();
    const key = await world.services.appointments.create({
      clientId: 'c1',
      serviceId: 's1',
      start: at(30, 14),
      currency: 'GEL',
      reminderChannel: 'telegram',
      reminderOffsetsMin: [48 * 60, 24 * 60, 3 * 60],
    });
    await world.services.sync.sync();
    expect(world.notifications.list().map((n) => n.fireAt)).toEqual([at(28, 14), at(29, 14), at(30, 11)]);
    const { text } = await world.services.messages.compose({ eventKey: key, type: 'client_reminder' });
    expect(text).toContain('Стоимость: 1 500 ₾.');
  });

  it('повторяющееся событие из приложения не изменяется', async () => {
    const world = await createWorld();
    const id = await world.calendar.createEvent('cal', { title: 'Курс', notes: '', start: at(29, 9), end: at(29, 10) });
    world.calendar.events.get(id)!.recurring = true;
    const [item] = await world.services.agenda.list(at(29, 0), at(30, 0));
    await expect(world.services.appointments.cancel(item!.key)).rejects.toThrow('повторяющееся');
    expect(world.calendar.events.size).toBe(1);
  });

  it('переименование клиента обновляет будущие события', async () => {
    const world = await withAppointment();
    await world.store.saveClient({ ...ANNA, name: 'Анна Петрова' });
    expect(await world.services.appointments.renameFutureEvents('c1', 'Анна')).toBe(1);
    expect(world.calendar.events.get(world.key)!.title).toBe('Анна Петрова — Маникюр');
  });

  it('находит пересечения по времени', async () => {
    const world = await withAppointment();
    expect(await world.services.appointments.conflicts(at(29, 14, 30), 60)).toHaveLength(1);
    expect(await world.services.appointments.conflicts(at(29, 14, 30), 60, world.key)).toHaveLength(0);
    expect(await world.services.appointments.conflicts(at(29, 15), 60)).toHaveLength(0);
  });
});

describe('сообщение и отметка «Отправлено»', () => {
  it('цена и подготовка берутся из карточки услуги в момент отправки', async () => {
    const world = await withAppointment();
    await world.store.saveService({ ...MANICURE, price: 1800, preparation: '' });
    const { text } = await world.services.messages.compose({ eventKey: world.key, type: 'client_reminder' });
    expect(text).toBe(
      'Здравствуйте, Анна! Напоминаем о записи 29 ноября в 14:00. Услуга: Маникюр. Стоимость: 1 800 ₽. Если нужно перенести, напишите, пожалуйста.',
    );
  });

  it('короткое сообщение и приветствие без записи', async () => {
    const world = await withAppointment();
    expect((await world.services.messages.compose({ eventKey: world.key, type: 'message' })).text).toBe(
      'Здравствуйте, Анна! Пишу по поводу записи 29 ноября в 14:00. Услуга: Маникюр.',
    );
    expect((await world.services.messages.compose({ clientId: 'c1', type: 'client_reminder' })).text).toBe(
      'Здравствуйте, Анна!',
    );
  });

  it('отметка ставится только вручную, снимается и сбрасывается переносом', async () => {
    const world = await withAppointment();
    await world.services.messages.compose({ eventKey: world.key, type: 'client_reminder' });
    expect((await world.services.agenda.find(world.key))!.sent).toBe(false);

    await world.services.appointments.mark(world.key, 'client_reminder', true);
    await world.services.sync.sync();
    expect((await world.services.agenda.find(world.key))!.sent).toBe(true);
    expect(world.notifications.list().map((n) => n.data.kind)).toEqual(['master']);

    world.calendar.move(world.key, at(30, 14));
    await world.services.sync.sync();
    expect((await world.services.agenda.find(world.key))!.sent).toBe(false);
    expect(world.notifications.list().map((n) => n.data.kind)).toEqual(['client', 'master']);

    await world.services.appointments.mark(world.key, 'client_reminder', true);
    await world.services.appointments.mark(world.key, 'client_reminder', false);
    expect((await world.services.agenda.find(world.key))!.sent).toBe(false);
  });

  it('отметка короткого сообщения не считается напоминанием', async () => {
    const world = await withAppointment();
    await world.services.appointments.mark(world.key, 'message', true);
    expect((await world.services.agenda.find(world.key))!.sent).toBe(false);
  });
});

describe('хранилище', () => {
  it('миграции применяются один раз и не стирают данные', async () => {
    const driver = memoryDriver();
    const store = await Store.open(driver);
    await store.saveClient(ANNA);
    await migrate(driver);
    const again = await Store.open(driver);
    expect(await again.getClient('c1')).toEqual(ANNA);
    const [version] = await driver.all<{ user_version: number }>('PRAGMA user_version');
    expect(Number(version!.user_version)).toBe(SCHEMA_VERSION);
  });

  it('отказывается открывать базу новой версии', async () => {
    const driver = memoryDriver();
    await driver.exec('PRAGMA user_version = 99');
    await expect(Store.open(driver)).rejects.toThrow('более новой версией');
  });

  it('настройки сохраняются, повреждённые заменяются стандартными', async () => {
    const driver = memoryDriver();
    const store = await Store.open(driver);
    await store.saveSettings({ ...(await store.getSettings()), countryCode: '+375' });
    expect((await store.getSettings()).countryCode).toBe('+375');
    await driver.run(`UPDATE settings SET value = '{oops' WHERE key = 'app'`);
    expect((await store.getSettings()).countryCode).toBe('+7');
  });

  it('находит дубликаты и удаляет клиента без удаления событий', async () => {
    const world = await withAppointment();
    expect((await world.store.findDuplicateClient('+79123456789', ''))?.id).toBe('c1');
    expect((await world.store.findDuplicateClient('', 'ANNA_K'))?.id).toBe('c1');
    expect(await world.store.findDuplicateClient('', '')).toBeNull();
    expect(await world.store.findDuplicateClient('+79123456789', '', 'c1')).toBeNull();
    await world.store.deleteClient('c1');
    expect(await world.store.listAppointments('cal')).toEqual([]);
    expect(world.calendar.events.size).toBe(1);
  });

  it('услуга с записями архивируется, без записей удаляется', async () => {
    const world = await withAppointment();
    expect(await world.store.deleteService('s1')).toBe('archived');
    expect(await world.store.deleteService(HAIRCUT.id)).toBe('deleted');
    expect((await world.store.listServices()).map((s) => [s.id, s.archived])).toEqual([['s1', true]]);
  });
});

describe('формы', () => {
  it('клиент: номер приводится к международному формату', () => {
    expect(buildClient({ name: ' Анна  П ', phone: '8 912 345-67-89', telegram: 't.me/anna_k', notes: '' }, '+7'))
      .toMatchObject({ name: 'Анна П', phone: '+79123456789', telegram: 'anna_k' });
    expect(() => buildClient({ name: '', phone: '', telegram: '', notes: '' }, '+7')).toThrow('имя');
    expect(() => buildClient({ name: 'А', phone: '123', telegram: '', notes: '' }, '+7')).toThrow('Номер');
    expect(() => buildClient({ name: 'А', phone: '', telegram: 'аня', notes: '' }, '+7')).toThrow('Username');
  });

  it('услуга: цена и подготовка необязательны', () => {
    expect(buildService({ name: 'Маникюр', duration: '60', price: '', preparation: ' ' })).toMatchObject({
      price: null,
      preparation: '',
    });
    expect(buildService({ name: 'М', duration: '60', price: '1 500,50', preparation: '' }).price).toBe(1500.5);
    expect(() => buildService({ name: 'М', duration: '0', price: '', preparation: '' })).toThrow('Длительность');
    expect(() => buildService({ name: 'М', duration: '60', price: 'дорого', preparation: '' })).toThrow('Цена');
  });

  it('настройки: сроки напоминаний и проверка времени', async () => {
    const { store } = await createWorld();
    const settings = await store.getSettings();
    const rules = settings.reminderRules.map(toRuleForm);
    expect(rules.map((r) => [r.amount, r.unit])).toEqual([['1', 'day'], ['1', 'hour']]);
    expect(buildSettings({ rules, settings }).reminderRules).toEqual(settings.reminderRules);
    expect(() => buildSettings({ rules: [{ ...rules[0]!, amount: '0' }], settings })).toThrow('Срок');
    expect(() =>
      buildSettings({ rules, settings: { ...settings, quietHours: { enabled: true, from: '25:00', to: '08:00' } } }),
    ).toThrow('тихих часов');
  });
});

describe('«Поделиться»', () => {
  const vcard = 'BEGIN:VCARD\nFN:Мария\nTEL:89990001122\nEND:VCARD';

  it('читает файл контакта', async () => {
    const draft = await readSharedContact(
      { files: [{ path: 'file:///cache/Мария.vcf', mimeType: 'text/x-vcard' }] },
      async () => vcard,
      '+7',
    );
    expect(draft).toMatchObject({ name: 'Мария', phone: '+79990001122' });
  });

  it('читает текст и берёт имя из заголовка', async () => {
    const draft = await readSharedContact({ text: '+7 999 000-11-22', title: 'Мария' }, async () => '', '+7');
    expect(draft).toMatchObject({ name: 'Мария', phone: '+79990001122' });
  });

  it('экранирует особые знаки в имени файла только на Android', () => {
    expect(toFileUri('file:///c/Аня #1 100%?.vcf', 'android')).toBe('file:///c/Аня %231 100%25%3F.vcf');
    expect(toFileUri('file:///c/a%20b.vcf', 'ios')).toBe('file:///c/a%20b.vcf');
    expect(toFileUri('content://x/1#2', 'android')).toBe('content://x/1#2');
  });

  it('пропускает посторонние файлы', async () => {
    const read = jest.fn(async () => vcard);
    const draft = await readSharedContact({ files: [{ path: 'file:///a.jpg', mimeType: 'image/jpeg' }] }, read, '+7');
    expect(read).not.toHaveBeenCalled();
    expect(draft.phone).toBe('');
  });
});
