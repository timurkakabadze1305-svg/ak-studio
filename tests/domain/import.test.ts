import { ClientIndex, fillBlanks } from '../../src/domain/clientMatch';
import { decodeText } from '../../src/domain/decode';
import { classifyEvent, EMPTY_CONTEXT, titleKey } from '../../src/domain/eventClassifier';
import { parseClientList } from '../../src/domain/listParser';
import type { Client } from '../../src/domain/types';

describe('разбор списка', () => {
  it('триста строк разных видов — триста клиентов, ни один не теряется', () => {
    const text = Array.from({ length: 300 }, (_, i) => {
      const n = String(i).padStart(4, '0');
      return [`Анна Тестова ${i} 8 999 100-${n.slice(0, 2)}-${n.slice(2)}`, `${i + 1}. Ольга 8999200${n}`, `+7999300${n}, Мария, маникюр`][i % 3]!;
    }).join('\n');
    const result = parseClientList(text);
    expect(result.clients).toHaveLength(300);
    expect(result.skipped).toEqual([]);
    expect(new Set(result.clients.map((c) => c.phone)).size).toBe(300);
  });

  it('сотни номеров одной строкой разбираются быстро и не склеиваются в одного человека', () => {
    const line = Array.from({ length: 400 }, (_, i) => `8 999 ${String(1000000 + i)}`).join(' ');
    const started = Date.now();
    expect(parseClientList(line).clients).toHaveLength(400);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('непонятые строки возвращаются, а не выбрасываются', () => {
    const result = parseClientList('Мои клиенты:\nАнна 89990001122\nнужно купить фольгу');
    expect(result.clients.map((c) => c.name)).toEqual(['Анна']);
    expect(result.skipped).toEqual(['Мои клиенты:', 'нужно купить фольгу']);
  });

  it('пометки, услуги и второй номер остаются в заметках', () => {
    const [client] = parseClientList('Эльмира (соседка), 89990003333, 89990003334, шеллак').clients;
    expect(client!.notes).toContain('соседка');
    expect(client!.notes).toContain('шеллак');
    expect(client!.notes).toContain('+7 999 000-33-34');
  });

  it('повторы внутри списка объединяются', () => {
    const result = parseClientList('Алия 89992220031\nАлия 8 999 222-00-31 педикюр');
    expect(result.clients).toHaveLength(1);
    expect(result.merged).toBe(1);
    expect(result.clients[0]!.notes).toContain('педикюр');
  });

  it('таблица с кавычками: запятая внутри ячейки не рвёт имя', () => {
    const [client] = parseClientList('Имя,Телефон,Заметка\n"Ким, Ольга",89990001122,"любит ""нюд"""').clients;
    expect(client).toMatchObject({ name: 'Ким, Ольга', phone: '+79990001122', notes: 'любит "нюд"' });
  });

  it('заголовок «Клиенты, телефоны» над обычными строками не превращает список в таблицу', () => {
    const result = parseClientList('Клиенты, телефоны\nАнна 89990001122\nРита 89990004545');
    expect(result.clients.map((c) => [c.name, c.phone])).toEqual([['Анна', '+79990001122'], ['Рита', '+79990004545']]);
  });

  it('посторонние «@ник» и почта сохраняются в заметках', () => {
    const [client] = parseClientList('Яна 89990003030 @yana_y @yana.nails yana@mail.example').clients;
    expect(client!.telegram).toBe('yana_y');
    expect(client!.notes).toContain('@yana.nails');
    expect(client!.notes).toContain('yana@mail.example');
  });

  it('vCard вперемешку со строками', () => {
    const result = parseClientList('BEGIN:VCARD\nFN:Зоя\nTEL:89990004949\nEND:VCARD\nРита 89990004545');
    expect(result.clients.map((c) => c.name).sort()).toEqual(['Зоя', 'Рита']);
  });
});

describe('кодировки файлов', () => {
  it('UTF-8, Windows-1251 из Excel и UTF-16', () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0xd0, 0x90]))).toBe('А');
    // «Аня;Ё» в Windows-1251.
    expect(decodeText(new Uint8Array([0xc0, 0xed, 0xff, 0x3b, 0xa8]))).toBe('Аня;Ё');
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x10, 0x04, 0x3d, 0x04]))).toBe('Ан');
    expect(decodeText(new Uint8Array([0xf0, 0x9f, 0x92, 0x85]))).toBe('💅');
  });
});

describe('защита от дублей', () => {
  const client = (id: string, name: string, phone = '', telegram = ''): Client => ({
    id, name, phone, telegram, notes: '', createdAt: 1,
  });

  it('по номеру — всегда, по имени — только без противоречий и если кандидат один', () => {
    const index = new ClientIndex([client('1', 'Анна', '+79990000001'), client('2', 'Анна', '+79990000002'), client('3', 'Петрова Ольга')]);
    expect(index.find({ name: 'Другое имя', phone: '+79990000002', telegram: '' })?.id).toBe('2');
    expect(index.find({ name: 'Анна', phone: '', telegram: '' })).toBeNull();
    expect(index.find({ name: 'Анна', phone: '+79990000003', telegram: '' })).toBeNull();
    expect(index.find({ name: 'ольга петрова', phone: '+79990000009', telegram: '' })?.id).toBe('3');
    expect(index.find({ name: 'Ольга П.', phone: '', telegram: '' })?.id).toBe('3');
    expect(index.find({ name: 'Ольга', phone: '', telegram: '' })).toBeNull();
    expect(index.similar('Ольга')?.id).toBe('3');
    expect(index.similar('Анна')).toBeNull();
  });

  it('дополняет только пустые поля', () => {
    const before = client('1', 'Анна', '+79990000001');
    expect(fillBlanks(before, { name: 'Аня', phone: '+70000000000', telegram: 'anna_k', notes: 'гель' })).toMatchObject({
      name: 'Анна', phone: '+79990000001', telegram: 'anna_k', notes: 'гель',
    });
    expect(fillBlanks(before, { name: 'Анна', phone: '', telegram: '' })).toBe(before);
    expect(fillBlanks(client('2', '+7 999 000-00-01', '+79990000001'), { name: 'Мила', phone: '', telegram: '' }).name).toBe('Мила');
  });
});

describe('обучение на решениях мастера', () => {
  const context = (memory: Partial<typeof EMPTY_CONTEXT.memory>) => ({
    ...EMPTY_CONTEXT, memory: { ...EMPTY_CONTEXT.memory, ...memory },
  });

  it('запомненное имя убирает сомнение и не меняет остальные ответы', () => {
    expect(classifyEvent({ summary: 'Зульфирочка' }).kind).toBe('unsure');
    const learned = context({ personNames: ['зульфирочка'] });
    expect(classifyEvent({ summary: 'Зульфирочка 15:00' }, learned).kind).toBe('client');
    expect(classifyEvent({ summary: 'Зульфирочка день рождения' }, learned).kind).toBe('skip');
    expect(classifyEvent({ summary: 'Обед' }, learned).kind).toBe('skip');
    expect(classifyEvent({ summary: 'Пробежка' }, learned).kind).toBe('unsure');
  });

  it('отмеченное «не клиент» и «клиент» действует на то же название', () => {
    const memory = context({ ignoredTitles: [titleKey('Катя брови')], includedTitles: [titleKey('Свадьба Маши')] });
    expect(classifyEvent({ summary: 'Катя брови 12:30' }, memory).kind).toBe('skip');
    expect(classifyEvent({ summary: 'Катя ресницы' }, memory).kind).toBe('client');
    expect(classifyEvent({ summary: 'Свадьба Маши' }, memory).kind).toBe('client');
  });

  it('номер из приглашения на видеовстречу не делает её записью клиента', () => {
    const guess = classifyEvent({ summary: 'Планёрка', description: 'https://zoom.us/j/1 Телефон для входа +7 495 000 11 22 ID' });
    expect(guess.kind).not.toBe('client');
  });
});
