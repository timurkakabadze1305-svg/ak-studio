/** Заготовленный текст сообщения с необязательными блоками цены и подготовки. */
import { currencySymbol, DEFAULT_CURRENCY, type CurrencyCode } from './currency';
import { formatDate, formatTime } from './dates';

export const PLACEHOLDERS = ['{имя}', '{дата}', '{время}', '{услуга}', '{цена_блок}', '{подготовка_блок}'] as const;

export interface TemplateValues {
  name: string;
  /** Начало визита из календаря; null — записи нет. */
  start: Date | null;
  service: string;
  price: number | null;
  currency?: CurrencyCode;
  preparation: string;
}

export function formatMoney(value: number): string {
  const [whole, fraction] = (Math.round(value * 100) / 100).toString().split('.');
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return fraction ? `${grouped},${fraction.padEnd(2, '0')}` : grouped;
}

export function formatPrice(price: number, currency: CurrencyCode = DEFAULT_CURRENCY): string {
  return `${formatMoney(price)} ${currencySymbol(currency)}`;
}

export function priceBlock(price: number | null, currency: CurrencyCode = DEFAULT_CURRENCY): string {
  return price === null || !Number.isFinite(price) ? '' : `Стоимость: ${formatPrice(price, currency)}.`;
}

export function preparationBlock(preparation: string): string {
  const text = preparation.trim();
  if (!text) return '';
  return `Не забудьте: ${text}${/[.!?…]$/.test(text) ? '' : '.'}`;
}

export function findUnknownPlaceholders(template: string): string[] {
  const known = new Set<string>(PLACEHOLDERS);
  const unknown = (template.match(/\{[^{}\n]*\}/g) ?? []).filter((p) => !known.has(p));
  return [...new Set(unknown)];
}

export function renderTemplate(template: string, values: TemplateValues): string {
  let source = template;
  // «Здравствуйте, {имя}!» без имени превращается в «Здравствуйте!».
  if (!values.name.trim()) source = source.replace(/,?[ \t]*\{имя\}/g, '');

  const plain: Record<string, string> = {
    '{имя}': values.name.trim(),
    '{дата}': values.start ? formatDate(values.start) : '',
    '{время}': values.start ? formatTime(values.start) : '',
    '{услуга}': values.service.trim(),
  };
  const blocks: Record<string, string> = {
    '{цена_блок}': priceBlock(values.price, values.currency),
    '{подготовка_блок}': preparationBlock(values.preparation),
  };

  // Один проход по шаблону: значения не подставляются повторно, а пробелы вокруг пустых блоков убираются.
  const tokens = source.split(/(\{имя\}|\{дата\}|\{время\}|\{услуга\}|\{цена_блок\}|\{подготовка_блок\})/);
  let out = '';
  let after: 'none' | 'emptyBlock' | 'block' = 'none';
  for (const token of tokens) {
    if (token === '') continue;
    if (token in blocks) {
      const block = blocks[token]!;
      if (!block) {
        after = 'emptyBlock';
        continue;
      }
      if (out && !/\s$/.test(out)) out += ' ';
      out += block;
      after = 'block';
      continue;
    }
    let text = token in plain ? plain[token]! : token;
    if (after === 'emptyBlock') {
      if (out === '' || /[ \t\n]$/.test(out)) text = text.replace(/^[ \t]+/, '');
      if (out === '' || out.endsWith('\n')) text = text.replace(/^\n/, '');
    } else if (after === 'block' && /^[^\s.,;:!?)»]/.test(text)) {
      text = ` ${text}`;
    }
    out += text;
    if (text) after = 'none';
  }
  if (after === 'emptyBlock') out = out.replace(/[ \t\n]+$/, '');
  return out.replace(/[ \t]+$/gm, '').trim();
}
