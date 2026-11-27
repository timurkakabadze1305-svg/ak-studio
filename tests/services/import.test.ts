/** Перенос из календаря и списка и резервная копия — на настоящем SQLite и поддельном календаре. */
import { parseMetadata } from '../../src/domain/metadata';
import { parseBackup } from '../../src/services/backup';
import { DEFAULT_CHOICES, normalizeCalendarUrl, readCalendar } from '../../src/services/importer';
import { createWorld, type TestWorld } from '../helpers/fakes';

const NOW = new Date(2026, 10, 27, 10, 0);
const pad = (n: number) => String(n).padStart(2, '0');
/** Местное «плавающее» время iCalendar. */
const wall = (d: Date) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute);

interface Entry {
  uid: string;
  summary: string;
  start: Date;
  description?: string;
  status?: string;
}

const ics = (...entries: Entry[]) =>
  [
    'BEGIN:VCALENDAR',
    ...entries.flatMap((e) => [
      'BEGIN:VEVENT', `UID:${e.uid}`, `SUMMARY:${e.summary}`, `DTSTART:${wall(e.start)}`,
      `DTEND:${wall(new Date(e.start.getTime() + 90 * 60_000))}`,
      ...(e.description ? [`DESCRIPTION:${e.description}`] : []),
      ...(e.status ? [`STATUS:${e.status}`] : []),
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ].join('\r\n');

const SOURCE: Entry[] = [
  { uid: 'a1', summary: 'Мария маникюр 89990005005', start: at(12, 1, 11) },
  { uid: 'a2', summary: 'Мария маникюр', start: at(12, 15, 11) },
  { uid: 'a3', summary: 'Анна — Маникюр', start: at(12, 2, 12), description: 'Телефон: +79123456789' },
  { uid: 'a4', summary: 'Обед', start: at(12, 2, 13) },
  { uid: 'a5', summary: 'Пробежка', start: at(12, 3, 8) },
  { uid: 'a6', summary: 'Юля коррекция', start: at(10, 5, 15) },
];

const run = (world: TestWorld, entries = SOURCE, choices = DEFAULT_CHOICES) =>
  world.services.importer.importCalendar(readCalendar(ics(...entries), NOW), choices);

const byName = async (world: TestWorld) => new Map((await world.store.listClients()).map((c) => [c.name, c]));

describe('спорные случаи импорта', () => {
  const SALON = 'Наш номер 89990009999';
  const day = (n: number) => at(12, n, 11);

  it('номер салона в описаниях не склеивает разных клиентов в одного', async () => {
    const world = await createWorld();
    const entries = ['Мария', 'Юлия', 'Ольга'].map((name, i) => (
      { uid: `s${i}`, summary: `${name} маникюр`, start: day(i + 1), description: SALON }
    ));
    const preview = await run(world, entries);
    expect(preview.sharedPhones).toEqual(['+7 999 000-99-99']);
    expect(preview.counts).toMatchObject({ appointmentsNew: 3, clientsNew: 3 });
    expect((await world.store.listClients()).filter((c) => c.phone === '+79990009999')).toEqual([]);
  });

  it('номер из описания одного человека с вариантами имени остаётся за ним', async () => {
    const world = await createWorld();
    const entries = ['Мария', 'Мария Иванова', 'Иванова Мария'].map((name, i) => (
      { uid: `m${i}`, summary: `${name} маникюр`, start: day(i + 1), description: 'Телефон: 89990008888' }
    ));
    const preview = await run(world, entries);
    expect(preview.sharedPhones).toEqual([]);
    expect(preview.counts.clientsNew).toBe(1);
  });

  it('пустые события собраны в одну группу, решение о них не запоминается', async () => {
    const world = await createWorld();
    const source = readCalendar(
      ics({ uid: 'e1', summary: '', start: day(1) }, { uid: 'e2', summary: '???', start: day(2) }, { uid: 'e3', summary: '—', start: day(3) }),
      NOW,
    );
    const preview = await world.services.importer.previewCalendar(source);
    expect(preview.groups).toHaveLength(1);
    expect(preview.groups[0]).toMatchObject({ kind: 'skip', count: 3, selected: false, selectedCount: 0 });
    const key = preview.groups[0]!.key;
    const result = await world.services.importer.importCalendar(source, { ...DEFAULT_CHOICES, include: { [key]: true } });
    expect(result.counts.appointmentsNew).toBe(3);
    expect((await world.store.getSettings()).importMemory.includedTitles).toEqual([]);
  });

  it('группа с разными решениями показывается по самому уверенному и называет число переносимых', async () => {
    const world = await createWorld();
    const preview = await world.services.importer.previewCalendar(
      readCalendar(
        ics({ uid: 'g1', summary: 'Запись', start: day(1) }, { uid: 'g2', summary: 'Запись', start: day(2), description: 'Мария 89990007777' }),
        NOW,
      ),
    );
    expect(preview.groups[0]).toMatchObject({ kind: 'client', selected: true, count: 2, selectedCount: 1 });
  });

  it('фрагмент без VCALENDAR переносится, полностью оборванный — объясняется', async () => {
    const fragment = 'BEGIN:VEVENT\nUID:f1\nSUMMARY:Мария маникюр\nDTSTART:20261201T110000\nEND:VEVENT\nBEGIN:VEVENT\nUID:f2';
    const source = readCalendar(fragment, NOW);
    expect(source.occurrences).toHaveLength(1);
    expect(source.broken).toBe(1);
    expect(() => readCalendar('BEGIN:VEVENT\nSUMMARY:Мария', NOW)).toThrow('Ни одно событие не прочиталось');
  });

  it('номер из списка уже занят другим именем: карточка одна, мастер предупреждён, имя не потеряно', async () => {
    const world = await createWorld();
    const preview = await world.services.importer.importList('Катя +79123456789');
    expect(preview.shared).toEqual([{ kept: 'Анна', other: 'Катя', contact: '+7 912 345-67-89' }]);
    expect((await world.store.listClients())[0]!.notes).toContain('также: Катя');
    const again = await world.services.importer.importList('Катя +79123456789');
    expect(again).toMatchObject({ fresh: 0, updated: 0, existing: 1 });
  });
});

describe('импорт календаря', () => {
  it('предпросмотр считает, но ничего не меняет', async () => {
    const world = await createWorld();
    const preview = await world.services.importer.previewCalendar(readCalendar(ics(...SOURCE), NOW));
    expect(preview.counts).toMatchObject({ appointmentsNew: 4, clientsNew: 2, clientsExisting: 1, skipped: 2 });
    expect(preview.groups.find((g) => g.title === 'Пробежка')).toMatchObject({ kind: 'unsure', selected: false });
    expect(preview.groups.find((g) => g.title === 'Обед')).toMatchObject({ kind: 'skip', selected: false });
    expect(world.calendar.events.size).toBe(0);
    expect(await world.store.listClients()).toHaveLength(1);
  });

  it('создаёт клиентов, услуги, события с меткой и записи', async () => {
    const world = await createWorld();
    await run(world);
    const clients = await byName(world);
    expect([...clients.keys()].sort()).toEqual(['Анна', 'Мария', 'Юля']);
    // Номер из одного события относится и к событию того же имени без номера.
    expect(clients.get('Мария')!.phone).toBe('+79990005005');
    expect(await world.store.listClientAppointments(clients.get('Мария')!.id)).toHaveLength(2);
    expect(await world.store.listClientAppointments('c1')).toHaveLength(1);
    const services = (await world.store.listServices()).map((s) => [s.name, s.durationMin]);
    expect(services).toContainEqual(['Коррекция', 90]);
    expect(services.filter(([name]) => name === 'Маникюр')).toHaveLength(1);

    const events = [...world.calendar.events.values()];
    expect(events).toHaveLength(4);
    const maria = events.find((e) => e.start.getTime() === at(12, 1, 11).getTime())!;
    expect(maria.title).toBe('Мария — Маникюр');
    expect(maria.notes).toContain('Мария маникюр 89990005005');
    expect(parseMetadata(maria.notes)).toMatchObject({ clientId: clients.get('Мария')!.id });
  });

  it('повторный импорт того же файла не создаёт дублей', async () => {
    const world = await createWorld();
    await run(world);
    const second = await run(world);
    expect(second.counts).toMatchObject({ appointmentsNew: 0, clientsNew: 0, existing: 4, linked: 0 });
    expect(world.calendar.events.size).toBe(4);
    expect(await world.store.listClients()).toHaveLength(3);
    expect(await world.store.listAllAppointments()).toHaveLength(4);
  });

  it('тот же визит из другого календаря (другой UID) не задваивается', async () => {
    const world = await createWorld();
    await run(world);
    const copy = SOURCE.map((e) => ({ ...e, uid: `other-${e.uid}` }));
    expect((await run(world, copy)).counts.appointmentsNew).toBe(0);
    expect(world.calendar.events.size).toBe(4);
  });

  it('перенос и отмена в источнике обновляют запись', async () => {
    const world = await createWorld();
    await run(world);
    const changed = SOURCE.map((e) =>
      e.uid === 'a1' ? { ...e, start: at(12, 4, 16) } : e.uid === 'a3' ? { ...e, status: 'CANCELLED' } : e,
    );
    expect((await run(world, changed)).counts).toMatchObject({ updated: 1, cancelled: 1, appointmentsNew: 0 });
    expect([...world.calendar.events.values()].map((e) => e.start.getTime())).toContain(at(12, 4, 16).getTime());
    expect(world.calendar.events.size).toBe(3);
    expect((await world.store.listClientAppointments('c1'))[0]!.status).toBe('cancelled');
    expect((await run(world, changed)).counts).toMatchObject({ updated: 0, cancelled: 0 });
  });

  it('ручные изменения мастера повторный импорт не отменяет', async () => {
    const world = await createWorld();
    await run(world);
    const event = [...world.calendar.events.values()].find((e) => e.start.getTime() === at(12, 1, 11).getTime())!;
    await world.services.appointments.update(event.id, { start: at(12, 1, 18) });
    const moved = SOURCE.map((e) => (e.uid === 'a1' ? { ...e, start: at(12, 4, 16) } : e));
    expect((await run(world, moved)).counts.updated).toBe(0);
    expect(world.calendar.events.get(event.id)!.start).toEqual(at(12, 1, 18));
  });

  it('отменённая мастером запись не воскресает', async () => {
    const world = await createWorld();
    await run(world);
    const event = [...world.calendar.events.values()].find((e) => e.start.getTime() === at(12, 1, 11).getTime())!;
    await world.services.appointments.cancel(event.id);
    expect((await run(world)).counts.appointmentsNew).toBe(0);
    expect(world.calendar.events.size).toBe(3);
  });

  it('уже лежащие в календаре телефона события привязываются без копий', async () => {
    const world = await createWorld();
    const id = await world.calendar.createEvent('cal', {
      title: 'Юля коррекция', notes: 'взять фото', start: at(10, 5, 15), end: at(10, 5, 16),
    });
    expect((await run(world)).counts).toMatchObject({ linked: 1, appointmentsNew: 3 });
    expect(world.calendar.events.size).toBe(4);
    expect(world.calendar.events.get(id)).toMatchObject({ title: 'Юля коррекция' });
    expect(world.calendar.events.get(id)!.notes).toContain('взять фото');
    expect(parseMetadata(world.calendar.events.get(id)!.notes)).not.toBeNull();
  });

  it('выбор мастера выполняется и запоминается', async () => {
    const world = await createWorld();
    const source = readCalendar(ics(...SOURCE), NOW);
    const preview = await world.services.importer.previewCalendar(source);
    const key = (title: string) => preview.groups.find((g) => g.title === title)!.key;
    await world.services.importer.importCalendar(source, {
      ...DEFAULT_CHOICES, include: { [key('Пробежка')]: true, [key('Юля коррекция')]: false },
    });
    expect([...(await byName(world)).keys()].sort()).toEqual(['Анна', 'Мария', 'Пробежка']);
    const { importMemory } = await world.store.getSettings();
    expect(importMemory.includedTitles).toEqual(['пробежка']);
    expect(importMemory.ignoredTitles).toEqual(['юля коррекция']);

    const next = await world.services.importer.previewCalendar(
      readCalendar(ics({ uid: 'n1', summary: 'Пробежка', start: at(12, 20, 8) }, { uid: 'n2', summary: 'Юля коррекция', start: at(12, 21, 8) }), NOW),
    );
    expect(next.groups.map((g) => [g.title, g.selected]).sort()).toEqual([['Пробежка', true], ['Юля коррекция', false]]);
  });

  it('без прошедших записей и с привязкой «похожих» клиентов по желанию', async () => {
    const world = await createWorld();
    await world.store.saveClient({ id: 'k', name: 'Юлия Ким', phone: '', telegram: '', notes: '', createdAt: 1 });
    await world.store.saveClient({ id: 'y', name: 'Катя Смирнова', phone: '+79990000077', telegram: '', notes: '', createdAt: 1 });
    const source = readCalendar(
      ics({ uid: 'k1', summary: 'Катя брови', start: at(12, 5, 10) }, { uid: 'old', summary: 'Катя брови', start: at(9, 1, 10) }),
      NOW,
    );
    const preview = await world.services.importer.previewCalendar(source, { ...DEFAULT_CHOICES, includePast: false });
    expect(preview.total).toBe(1);
    expect(preview.similar).toEqual([{ name: 'Катя', clientName: 'Катя Смирнова', count: 1 }]);
    expect(preview.counts).toMatchObject({ clientsNew: 1 });
    await world.services.importer.importCalendar(source, { include: {}, includePast: false, linkSimilar: true });
    expect(await world.store.listClientAppointments('y')).toHaveLength(1);
    expect(await world.store.listClients()).toHaveLength(3);
  });

  it('после импорта большой истории синхронизация ничего не отменяет и не опрашивает события по одному', async () => {
    const world = await createWorld();
    const many = Array.from({ length: 600 }, (_, i) => ({
      uid: `h${i}`, summary: `Анна маникюр 8999${String(1000000 + (i % 300))}`,
      start: new Date(2026, 10, 27 - 400 + Math.floor(i / 2), 9 + (i % 2) * 3),
    }));
    expect((await run(world, many)).counts).toMatchObject({ appointmentsNew: 600, clientsNew: 300 });
    const single = jest.spyOn(world.calendar, 'getEvent');
    await world.services.sync.sync();
    expect(single).not.toHaveBeenCalled();
    expect((await world.store.listAllAppointments()).every((a) => a.status === 'scheduled')).toBe(true);
    // Удалённое из календаря прошедшее событие по-прежнему замечается.
    const old = [...world.calendar.events.values()].find((e) => e.start < at(6, 1, 0))!;
    await world.calendar.deleteEvent(old.id);
    await world.services.sync.sync();
    expect((await world.store.listAllAppointments()).filter((a) => a.status === 'cancelled')).toHaveLength(1);
  });

  it('объясняет, если вместо календаря пришла страница или не та ссылка', () => {
    expect(() => readCalendar('<html>вход</html>', NOW)).toThrow('не файл календаря');
    expect(normalizeCalendarUrl('webcal://p01-caldav.icloud.com/published/2/abc')).toBe(
      'https://p01-caldav.icloud.com/published/2/abc',
    );
    expect(normalizeCalendarUrl(' Вот: https://example.com/a.ics ')).toBe('https://example.com/a.ics');
    expect(() => normalizeCalendarUrl('календарь')).toThrow('webcal://');
    expect(() => normalizeCalendarUrl('https://calendar.google.com/calendar/embed?src=x')).toThrow('iCal');
  });
});

describe('импорт списка', () => {
  const LIST = 'Анна +7 912 345-67-89 @anna_new\nМария 8 999 000-11-22 маникюр\nОльга\nМария 89990001122';

  it('новые добавляются, имеющиеся дополняются, повторный импорт ничего не меняет', async () => {
    const world = await createWorld();
    await world.store.saveClient({ id: 'c1', name: 'Анна', phone: '+79123456789', telegram: '', notes: 'своя', createdAt: 1 });
    const preview = await world.services.importer.previewList(LIST);
    expect(preview).toMatchObject({ fresh: 2, updated: 1, existing: 0, merged: 1, withoutPhone: 1 });
    expect(await world.store.listClients()).toHaveLength(1);
    await world.services.importer.importList(LIST);
    const clients = await byName(world);
    expect(clients.size).toBe(3);
    expect(clients.get('Анна')).toMatchObject({ telegram: 'anna_new', notes: 'своя' });
    const again = await world.services.importer.importList(LIST);
    expect(again).toMatchObject({ fresh: 0, updated: 0, existing: 3 });
    expect(await world.store.listClients()).toHaveLength(3);
  });

  it('список, а затем календарь: записи привязываются к тем же клиентам', async () => {
    const world = await createWorld({ seed: false });
    await world.services.importer.importList('Мария Белова 89990005005\nЮля Ким 89990006006');
    await run(world, [
      { uid: '1', summary: 'Мария Белова маникюр', start: at(12, 1, 11) },
      { uid: '2', summary: 'Юля К. коррекция', start: at(12, 1, 15) },
    ]);
    expect(await world.store.listClients()).toHaveLength(2);
    expect(await world.store.listAllAppointments()).toHaveLength(2);
  });
});

describe('резервная копия', () => {
  async function filled() {
    const world = await createWorld();
    await run(world);
    const key = [...world.calendar.events.values()].find((e) => e.start > NOW)!.id;
    await world.services.appointments.mark(key, 'client_reminder', true);
    await world.store.saveSettings({ ...(await world.store.getSettings()), template: 'Привет, {имя}!' });
    return world;
  }

  it('восстанавливает всё на пустом устройстве', async () => {
    const source = await filled();
    const { content, name, clients, appointments } = await source.services.backup.export();
    expect(name).toBe('zapisi-backup-2026-11-27_10-00.json');
    expect([clients, appointments]).toEqual([3, 4]);

    const target = await createWorld({ seed: false });
    const result = await target.services.backup.restore(content);
    expect(result).toMatchObject({ clientsAdded: 3, appointmentsAdded: 4, eventsAdded: 4, lost: 0, settingsRestored: true });
    expect(await target.store.listClients()).toEqual(await source.store.listClients());
    expect(await target.store.listServices()).toEqual(await source.store.listServices());
    expect((await target.store.getSettings()).template).toBe('Привет, {имя}!');
    expect(await target.store.listAllLog()).toHaveLength(1);
    const dates = (w: TestWorld) => [...w.calendar.events.values()].map((e) => [e.title, e.start.getTime()]).sort();
    expect(dates(target)).toEqual(dates(source));
    // Отметка «Отправлено» действует на восстановленной записи.
    const agenda = await target.services.agenda.list(NOW, at(12, 31, 0));
    expect(agenda.filter((i) => i.sent)).toHaveLength(1);
    expect(agenda.every((i) => i.client !== null)).toBe(true);
  });

  it('повторное восстановление и восстановление поверх данных ничего не задваивают и не затирают', async () => {
    const world = await filled();
    const { content } = await world.services.backup.export();
    const client = (await byName(world)).get('Юля')!;
    await world.store.saveClient({ ...client, name: 'Юлия' });
    const result = await world.services.backup.restore(content);
    expect(result).toMatchObject({ clientsAdded: 0, appointmentsAdded: 0, eventsAdded: 0, settingsRestored: false });
    expect(await world.store.listClients()).toHaveLength(3);
    expect(world.calendar.events.size).toBe(4);
    expect(await world.store.listAllLog()).toHaveLength(1);
    expect((await world.store.getClient(client.id))!.name).toBe('Юлия');
  });

  it('если база потеряна, а календарь цел, события не копируются', async () => {
    const source = await filled();
    const { content } = await source.services.backup.export();
    const target = await createWorld({ seed: false });
    for (const [id, event] of source.calendar.events) target.calendar.events.set(id, event);
    expect(await target.services.backup.restore(content)).toMatchObject({ appointmentsAdded: 4, eventsAdded: 0 });
    expect(target.calendar.events.size).toBe(4);
  });

  it('из календаря телефона берутся только визиты клиентов', async () => {
    const world = await filled();
    await world.calendar.createEvent('cal', { title: 'Личное', notes: 'секрет', start: at(12, 9, 9), end: at(12, 9, 10) });
    expect((await world.services.backup.export()).content).not.toContain('секрет');
  });

  it('отклоняет чужие и повреждённые файлы, пропускает испорченные строки', async () => {
    const world = await createWorld();
    await expect(world.services.backup.restore('не json')).rejects.toThrow('не JSON');
    await expect(world.services.backup.restore('{"clients": []}')).rejects.toThrow('Это не резервная копия');
    await expect(world.services.backup.restore('{"app":"zapisi-klientov","format":9,"clients":[]}')).rejects.toThrow('новой версией');
    const { broken, file } = parseBackup(
      '{"app":"zapisi-klientov","format":1,"clients":[{"id":"a","name":"Анна"},{"name":"без id"},5],"settings":{"template":7,"slotStepMin":"x"}}',
    );
    expect(broken).toBe(2);
    expect(file.clients).toHaveLength(1);
    expect(file.settings).toEqual({});
  });
});
