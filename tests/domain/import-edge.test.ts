/** Спорные случаи разбора: телефоны, слитные строки, служебные события, фрагменты .ics. */
import { classifyEvent, EMPTY_CONTEXT } from '../../src/domain/eventClassifier';
import { expandCalendar, looksLikeCalendar, parseIcs } from '../../src/domain/ics';
import { parseClientList } from '../../src/domain/listParser';
import { toNominative } from '../../src/domain/personName';
import { findPhones, hasUnreadNumber, normalizePhone } from '../../src/domain/phone';
import { splitNameFromService } from '../../src/domain/words';

describe('нестандартные телефоны', () => {
  it.each([
    ['Анна89991112233', '+79991112233'],
    ['89991112233Мария', '+79991112233'],
    ['т.8-999-111-22-33', '+79991112233'],
    ['8 999 111 22 О3', '+79991112203'],
    ['701 111 22 33', '+77011112233'],
    ['998 90 111 22 33', '+998901112233'],
    ['995555112233', '+995555112233'],
    ['375 29 111-22-33', '+375291112233'],
    ['374 91 11 22 33', '+37491112233'],
    ['800 123-45-67', '+78001234567'],
  ])('находит «%s»', (text, phone) => {
    expect(findPhones(text)).toEqual([phone]);
  });

  it('два номера через косую черту — оба', () => {
    expect(findPhones('89991112233/89994445566')).toEqual(['+79991112233', '+79994445566']);
  });

  // Раньше такие строки молча превращались в чужие номера.
  it.each([
    '899911122', '8 999 111 22 3', '8999111223', '8 495 123 45 6', '8 029 111-22-33', '998 90 111 22 3',
    '899911122334', '4276 1234 5678 9012',
  ])('не придумывает номер из «%s»', (text) => {
    expect(findPhones(text)).toEqual([]);
  });

  it('неполный номер в поле контакта тоже отклоняется', () => {
    expect(normalizePhone('8 912 345-67-8')).toBeNull();
    expect(normalizePhone('899912345678')).toBeNull();
    expect(normalizePhone('+7 912 345 67 89')).toBe('+79123456789');
    expect(normalizePhone('812 123 45 67')).toBe('+78121234567');
  });

  it('цена после номера не склеивается с ним, username и почта номерами не считаются', () => {
    expect(findPhones('8(999)111-22-33 - 1500р')).toEqual(['+79991112233']);
    expect(findPhones('@anna89991112233 ivan.89991112233@mail.example')).toEqual([]);
  });

  it('отличает неразобранный номер от строки без номера', () => {
    expect(hasUnreadNumber('Анна 899911122')).toBe(true);
    expect(hasUnreadNumber('Мои клиенты:')).toBe(false);
    expect(hasUnreadNumber('Запись 12.05.2026 в 14:30')).toBe(false);
    expect(hasUnreadNumber('Анна 89991112233')).toBe(false);
  });
});

describe('имя и услуга одним словом', () => {
  it('делит имя и услугу, но не двойные названия', () => {
    expect(splitNameFromService('Анна-маникюр')).toBe('Анна маникюр');
    expect(splitNameFromService('Эвита-брови')).toBe('Эвита брови');
    expect(splitNameFromService('Анна-Мария')).toBe('Анна-Мария');
    expect(splitNameFromService('Гель-лак')).toBe('Гель-лак');
    expect(splitNameFromService('Смарт-педикюр')).toBe('Смарт-педикюр');
  });

  it('«записала Олю» → «Оля», незнакомые имена не меняются', () => {
    expect(toNominative('Олю', 'Записала Олю', false)).toBe('Оля');
    expect(toNominative('Эвиту', 'Записала Эвиту', false)).toBe('Эвиту');
    expect(toNominative('Олю', 'Олю', false)).toBe('Олю');
  });
});

describe('строки списка', () => {
  it('разделители и пустые строки не попадают в «Не разобрано»', () => {
    const result = parseClientList('Анна 89990001122\n-----\n***\n• • •\nМария 89990003344');
    expect(result.clients).toHaveLength(2);
    expect(result.skipped).toEqual([]);
  });

  it('разные имена с одним номером объединяются и сообщаются, варианты одного имени — молча', () => {
    const result = parseClientList('Анна 89990001122\nКатя 89990001122\nАнна Петрова 89990001122');
    expect(result.clients).toHaveLength(1);
    expect(result.shared).toEqual([{ kept: 'Анна', other: 'Катя', contact: '+7 999 000-11-22' }]);
    expect(result.clients[0]!.notes).toContain('также: Катя');
  });

  it('склеенные имя и услуга: имя в карточке, услуга в заметке', () => {
    const [client] = parseClientList('Анна-маникюр 89990001122').clients;
    expect(client).toMatchObject({ name: 'Анна', notes: 'маникюр' });
  });
});

describe('пустые и служебные события', () => {
  const kind = (summary: string, description = '') => classifyEvent({ summary, description }, EMPTY_CONTEXT);

  it.each(['Новое событие', '(без названия)', 'Без темы', 'Бронь', 'Запись', 'Busy', '???', '—', '10:00', '✂️'])(
    'служебное «%s» пропускается',
    (summary) => expect(kind(summary)).toMatchObject({ kind: 'skip', reason: 'service', name: '' }),
  );

  it('совсем пустое событие', () => {
    expect(kind('')).toMatchObject({ kind: 'skip', reason: 'empty' });
  });

  it('служебное название с клиентом в описании — запись', () => {
    expect(kind('Бронь', 'Анна 89990001122')).toMatchObject({ kind: 'client', name: 'Анна', phone: '+79990001122' });
    expect(kind('', 'Мария Иванова')).toMatchObject({ kind: 'client', name: 'Мария Иванова' });
  });

  it('отмена и неявка в названии — на проверку, «без отмены» — обычная запись', () => {
    expect(kind('Анна маникюр отмена')).toMatchObject({ kind: 'unsure', reason: 'cancelled_title', name: 'Анна' });
    expect(kind('Маникюр', 'Клиент: Анна\nСтатус: отменена')).toMatchObject({ kind: 'unsure', reason: 'cancelled_title' });
    expect(kind('Анна маникюр, предоплата без отмены').kind).toBe('client');
    expect(kind('Отмена тренировки').kind).toBe('skip');
  });

  it('день рождения из контактов не становится клиентом', () => {
    expect(kind('🎂 Анна')).toMatchObject({ kind: 'skip', reason: 'personal' });
  });

  it('личное слово рядом с номером не прячет событие', () => {
    expect(kind('Алина 89990001122 после обеда').kind).toBe('unsure');
    expect(kind('Обед').kind).toBe('skip');
    // Номер клиники в описании личное дело клиентским не делает.
    expect(kind('Стоматолог', '+7 999 000-11-22').kind).toBe('skip');
  });

  it('услуга берётся из описания, но не из заметки', () => {
    expect(kind('Анна', 'педикюр с покрытием').service).toBe('Педикюр с покрытием');
    expect(kind('Анна', 'аллергия на гель').service).toBe('');
    expect(kind('Анна', 'любит нюдовый лак, звонить после шести').service).toBe('');
  });

  it('служебное название с услугой в описании не прячется', () => {
    expect(kind('Запись онлайн', 'Услуга: Маникюр')).toMatchObject({ kind: 'unsure', reason: 'service_only' });
  });

  it('прилагательное услуги, «врач» и номер заказа не становятся клиентом', () => {
    expect(kind('Свадебный макияж Анна')).toMatchObject({ kind: 'client', name: 'Анна' });
    expect(kind('Врач Анна Петровна').kind).toBe('skip');
    expect(parseClientList('Анна 89990001122 заказ №4567890123').clients).toHaveLength(1);
    expect(findPhones('ИНН 7701234567')).toEqual([]);
    expect(findPhones('тел № 89990001122')).toEqual(['+79990001122']);
    expect(parseClientList('Анна.Смирнова 89990001122\nТелефон Ольги 89990003344').clients.map((c) => c.name))
      .toEqual(['Анна Смирнова', 'Ольга']);
  });

  it('адрес с точкой не рассыпается на имя', () => {
    expect(parseClientList('ул.Ленина, Анна 89990001122').clients[0]).toMatchObject({ name: 'Анна' });
    expect(findPhones('vk.com/id89990001122')).toEqual([]);
  });

  it('номер из описания помечается отдельно, а исключённый не берётся', () => {
    expect(kind('Анна', 'тел 89990001122').phoneFromDescription).toBe(true);
    expect(kind('Анна 89990001122').phoneFromDescription).toBe(false);
    const ignored = classifyEvent(
      { summary: 'Анна', description: 'Телефон: 89990001122' },
      { ...EMPTY_CONTEXT, ignoredPhones: new Set(['+79990001122']) },
    );
    expect(ignored).toMatchObject({ kind: 'client', name: 'Анна', phone: '' });
  });
});

describe('вставленный фрагмент .ics', () => {
  const event = (uid: string, extra: string[] = []) => [
    'BEGIN:VEVENT', `UID:${uid}`, 'SUMMARY:Анна маникюр', 'DTSTART:20261201T110000', ...extra, 'END:VEVENT',
  ];
  const expand = (text: string) => expandCalendar(parseIcs(text), new Date(2026, 0, 1), new Date(2028, 0, 1));

  it('события без обёртки VCALENDAR читаются', () => {
    const text = [...event('1'), ...event('2')].join('\n');
    expect(looksLikeCalendar(text)).toBe(true);
    expect(expand(text)).toHaveLength(2);
    expect(parseIcs(text).broken).toBe(0);
  });

  it('текст, сдвинутый вправо целиком, читается вместе с переносами строк', () => {
    const lines = ['BEGIN:VEVENT', 'UID:1', 'SUMMARY:Анна ман', ' икюр', 'DTSTART:20261201T110000', 'END:VEVENT'];
    expect(expand(lines.map((l) => `    ${l}`).join('\n'))[0]!.summary).toBe('Анна маникюр');
  });

  it('оборванные события и события без даты считаются, а не теряются молча', () => {
    const text = [
      'BEGIN:VEVENT', 'UID:a', 'SUMMARY:без конца', 'DTSTART:20261201T100000',
      ...event('b'),
      'BEGIN:VEVENT', 'UID:c', 'SUMMARY:без даты', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:d', 'SUMMARY:обрыв',
    ].join('\n');
    expect(parseIcs(text).broken).toBe(3);
    expect(expand(text).map((o) => o.key)).toEqual(['b']);
  });

  it('номер из поля «Место» берётся, адрес — нет', () => {
    expect(expand(event('1', ['LOCATION:+7 999 000-11-22']).join('\n'))[0]!.description).toBe('+7 999 000-11-22');
    expect(expand(event('1', ['LOCATION:ул. Ленина\\, 5\\, кв. 12']).join('\n'))[0]!.description).toBe('');
  });
});
