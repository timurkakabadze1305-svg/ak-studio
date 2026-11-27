import { draftFromContact, extractContact } from '../../src/domain/contactText';
import { findPhones, formatPhone, normalizePhone } from '../../src/domain/phone';
import { findUsernames, normalizeUsername } from '../../src/domain/telegram';
import { parseVCards } from '../../src/domain/vcard';

describe('номера телефонов', () => {
  it.each([
    ['8 (912) 345-67-89', '+79123456789'],
    ['+7 912 345 67 89', '+79123456789'],
    ['79123456789', '+79123456789'],
    ['9123456789', '+79123456789'],
    ['+7 (912) 345‑67‑89', '+79123456789'],
    ['‪+7 912 345-67-89‬', '+79123456789'],
    ['tel:+79123456789', '+79123456789'],
    ['8 912 345-67-89 доб. 123', '+79123456789'],
    ['+375 29 123-45-67', '+375291234567'],
    ['00 995 555 12 34 56', '+995555123456'],
  ])('%s → %s', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });

  it.each(['', '12345', 'позвони мне', '+7 912 345', '++79123456789', '+7 912 345 67 89 00'])(
    'отклоняет «%s»',
    (raw) => expect(normalizePhone(raw)).toBeNull(),
  );

  it('учитывает другой код страны по умолчанию', () => {
    expect(normalizePhone('029 123-45-67', '+375')).toBe('+375291234567');
    expect(normalizePhone('555 12 34 56', '+995')).toBe('+995555123456');
  });

  it('форматирует номера зоны +7', () => {
    expect(formatPhone('+79123456789')).toBe('+7 912 345-67-89');
    expect(formatPhone('+375291234567')).toBe('+375291234567');
  });

  it('находит несколько номеров и не путает их с датами и ценами', () => {
    const text = 'Запись 12.05.2026 в 14:30, цена 1 500 000. Тел: 8-912-345-67-89, второй +7 (999) 000-11-22';
    expect(findPhones(text)).toEqual(['+79123456789', '+79990001122']);
  });

  it('берёт номер из ссылки wa.me', () => {
    expect(findPhones('Пишите: https://wa.me/79123456789')).toEqual(['+79123456789']);
  });
});

describe('username Telegram', () => {
  it.each([
    ['@anna_nails', 'anna_nails'],
    ['https://t.me/anna_nails', 'anna_nails'],
    ['t.me/anna_nails?start=1', 'anna_nails'],
    ['tg://resolve?domain=anna_nails', 'anna_nails'],
  ])('%s → %s', (raw, expected) => expect(normalizeUsername(raw)).toBe(expected));

  it.each(['@ab', 'анна', 'https://t.me/share', 't.me/+AbCdEf123'])('отклоняет %s', (raw) => {
    expect(normalizeUsername(raw)).toBeNull();
  });

  it('не принимает e-mail за username', () => {
    expect(findUsernames('почта anna@example.com, телеграм @anna_k')).toEqual(['anna_k']);
  });
});

describe('vCard', () => {
  it('разбирает контакт из WhatsApp', () => {
    const card = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Петрова;Анна;;;',
      'FN:Анна Петрова',
      'item1.TEL;waid=79123456789:+7 912 345-67-89',
      'item1.X-ABLabel:Мобильный',
      'END:VCARD',
    ].join('\r\n');
    expect(parseVCards(card)).toEqual([{ name: 'Анна Петрова', phones: ['+7 912 345-67-89'], telegram: '' }]);
  });

  it('декодирует quoted-printable с переносом строки (старые Android)', () => {
    const card = [
      'BEGIN:VCARD',
      'VERSION:2.1',
      'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=D0=90=D0=BD=D0=BD=',
      '=D0=B0',
      'TEL;HOME:84950000000',
      'TEL;CELL;PREF:89123456789',
      'END:VCARD',
    ].join('\n');
    const [contact] = parseVCards(card);
    expect(contact!.name).toBe('Анна');
    expect(contact!.phones[0]).toBe('89123456789');
  });

  it('собирает имя из N, склеивает перенесённые строки и находит Telegram', () => {
    const card = 'BEGIN:VCARD\nN:Иванова;Мария;;;\nTEL;VALUE=uri:tel:+79990001122\nURL:https://t.me/maria\n _iv\nEND:VCARD';
    expect(parseVCards(card)).toEqual([{ name: 'Мария Иванова', phones: ['+79990001122'], telegram: 'maria_iv' }]);
  });
});

describe('разбор текста', () => {
  it.each([
    ['Анна Петрова +7 912 345-67-89', 'Анна Петрова', '+79123456789', ''],
    ['Имя: Мария\nТелефон: 89990001122', 'Мария', '+79990001122', ''],
    ['Здравствуйте! Меня зовут Ольга, мой номер 8 912 345 67 89', 'Ольга', '+79123456789', ''],
    ['Света @sveta_k', 'Света', '', 'sveta_k'],
    ['89123456789', '', '+79123456789', ''],
    ['Здравствуйте, хочу записаться на маникюр 89123456789', '', '+79123456789', ''],
    ['https://t.me/anna_nails', '', '', 'anna_nails'],
  ])('%s', (text, name, phone, telegram) => {
    expect(extractContact(text)).toMatchObject({ name, phone, telegram });
  });

  it('понимает vCard внутри текста', () => {
    expect(extractContact('BEGIN:VCARD\nFN:Анна\nTEL:89123456789\nEND:VCARD')).toMatchObject({
      name: 'Анна',
      phone: '+79123456789',
    });
  });

  it('нормализует номера контакта телефона и убирает дубликаты', () => {
    const draft = draftFromContact({ name: ' Анна ', phones: ['8 912 345-67-89', '+79123456789', '*100#', '84950000000'] });
    expect(draft).toMatchObject({ name: 'Анна', phone: '+79123456789', phones: ['+79123456789', '+74950000000'] });
  });
});
