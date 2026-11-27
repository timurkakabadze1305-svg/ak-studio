import { buildChannelAction, channelProblem } from '../../src/domain/channels';
import { DEFAULT_TEMPLATE, GREETING_TEMPLATE } from '../../src/domain/defaults';
import { formatMetadata, parseMetadata, stripMetadata, withMetadata } from '../../src/domain/metadata';
import { findUnknownPlaceholders, formatMoney, formatPrice, priceBlock, renderTemplate, type TemplateValues } from '../../src/domain/template';

const values = (patch: Partial<TemplateValues> = {}): TemplateValues => ({
  name: 'Анна',
  start: new Date(2026, 10, 28, 14, 30),
  service: 'Окрашивание',
  price: 2500,
  preparation: 'не мойте голову за 2 часа',
  ...patch,
});

const HEAD = 'Здравствуйте, Анна! Напоминаем о записи 28 ноября в 14:30. Услуга: Окрашивание.';
const TAIL = 'Если нужно перенести, напишите, пожалуйста.';

describe('стартовый шаблон', () => {
  it('с ценой и подготовкой', () => {
    expect(renderTemplate(DEFAULT_TEMPLATE, values())).toBe(
      `${HEAD} Стоимость: 2 500 ₽. Не забудьте: не мойте голову за 2 часа. ${TAIL}`,
    );
  });

  it('без цены', () => {
    expect(renderTemplate(DEFAULT_TEMPLATE, values({ price: null }))).toBe(
      `${HEAD} Не забудьте: не мойте голову за 2 часа. ${TAIL}`,
    );
  });

  it('без подготовки', () => {
    expect(renderTemplate(DEFAULT_TEMPLATE, values({ preparation: '  ' }))).toBe(`${HEAD} Стоимость: 2 500 ₽. ${TAIL}`);
  });

  it('без обоих блоков не остаётся лишних пробелов', () => {
    expect(renderTemplate(DEFAULT_TEMPLATE, values({ price: null, preparation: '' }))).toBe(`${HEAD} ${TAIL}`);
  });

  it('нулевая цена считается заполненной, точка не дублируется', () => {
    const text = renderTemplate(DEFAULT_TEMPLATE, values({ price: 0, preparation: 'приходите без макияжа!' }));
    expect(text).toContain('Стоимость: 0 ₽. Не забудьте: приходите без макияжа! Если');
  });
});

describe('произвольный шаблон', () => {
  it('блоки на отдельных строках исчезают вместе со строкой', () => {
    const template = '{имя}, ждём {дата}.\n{цена_блок}\n{подготовка_блок}\nДо встречи!';
    expect(renderTemplate(template, values({ price: null, preparation: '' }))).toBe('Анна, ждём 28 ноября.\nДо встречи!');
  });

  it('блоки подряд без пробелов разделяются', () => {
    expect(renderTemplate('Ок.{цена_блок}{подготовка_блок}Пока', values({ preparation: 'паспорт' }))).toBe(
      'Ок. Стоимость: 2 500 ₽. Не забудьте: паспорт. Пока',
    );
  });

  it('значения не подставляются повторно, неизвестные поля сохраняются', () => {
    expect(renderTemplate('{имя} {адрес}', values({ name: '{дата}' }))).toBe('{дата} {адрес}');
    expect(findUnknownPlaceholders('{имя} {адрес} {адрес}')).toEqual(['{адрес}']);
  });

  it('приветствие без имени остаётся грамотным', () => {
    expect(renderTemplate(GREETING_TEMPLATE, values({ name: '' }))).toBe('Здравствуйте!');
  });

  it('форматирует деньги и поддерживает RUB, GEL, USD, UAH', () => {
    expect(formatMoney(1234567)).toBe('1 234 567');
    expect(formatMoney(999.5)).toBe('999,50');
    expect(formatPrice(100, 'RUB')).toBe('100 ₽');
    expect(formatPrice(85, 'GEL')).toBe('85 ₾');
    expect(formatPrice(50, 'USD')).toBe('50 $');
    expect(formatPrice(1200, 'UAH')).toBe('1 200 ₴');
    expect(priceBlock(85, 'GEL')).toBe('Стоимость: 85 ₾.');
    expect(renderTemplate(DEFAULT_TEMPLATE, values({ price: 85, currency: 'GEL', preparation: '' }))).toContain(
      'Стоимость: 85 ₾.',
    );
  });
});

describe('служебная метка события', () => {
  const meta = { clientId: 'c1', serviceId: 's1', uid: 'a1' };

  it('записывается и читается', () => {
    expect(parseMetadata(formatMetadata(meta))).toEqual(meta);
  });

  it('читается из HTML после правки в Google Календаре', () => {
    const html = '<p>Заметка</p><br>&#91;zapis&nbsp;client=c1 service=s1 id=a1&#93;';
    expect(parseMetadata(html)).toEqual(meta);
    expect(stripMetadata(html)).toBe('Заметка');
  });

  it('сохраняет текст мастера и не дублирует метку', () => {
    const first = withMetadata('Взять образец', meta);
    const second = withMetadata(first, { ...meta, serviceId: 's2' });
    expect(second).toBe('Взять образец\n\n[zapis client=c1 service=s2 id=a1]');
  });

  it('игнорирует чужие описания', () => {
    expect(parseMetadata('Обычная встреча [важно]')).toBeNull();
    expect(parseMetadata(null)).toBeNull();
  });
});

describe('каналы', () => {
  const anna = { phone: '+79123456789', telegram: 'anna' };
  const text = 'Привет & до встречи?';

  it('WhatsApp: номер без «+» и закодированный текст', () => {
    expect(buildChannelAction('whatsapp', anna, text)).toEqual({
      type: 'url',
      url: `https://wa.me/79123456789?text=${encodeURIComponent(text)}`,
      copyText: null,
    });
  });

  it('Telegram: чат по username, иначе «Поделиться»', () => {
    expect(buildChannelAction('telegram', anna, text)).toMatchObject({
      url: expect.stringContaining('https://t.me/anna?text='),
      copyText: text,
    });
    expect(buildChannelAction('telegram', { ...anna, telegram: '' }, text)).toEqual({ type: 'share', text });
  });

  it('Viber, SMS и «Другое»', () => {
    expect(buildChannelAction('viber', anna, text)).toMatchObject({
      url: `viber://forward?text=${encodeURIComponent(text)}`,
    });
    expect(buildChannelAction('sms', anna, text)).toEqual({ type: 'sms', phone: anna.phone, text });
    expect(buildChannelAction('other', anna, text)).toEqual({ type: 'share', text });
  });

  it('без номера SMS и WhatsApp недоступны', () => {
    const noPhone = { phone: '', telegram: 'anna' };
    expect(channelProblem('sms', noPhone)).toBe('Нет номера телефона');
    expect(() => buildChannelAction('whatsapp', noPhone, text)).toThrow();
    expect(channelProblem('telegram', noPhone)).toBeNull();
  });
});
