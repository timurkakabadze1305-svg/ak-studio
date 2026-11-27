/** Поддерживаемые валюты приложения. */

export type CurrencyCode = 'RUB' | 'GEL' | 'USD' | 'UAH';

export interface CurrencyInfo {
  code: CurrencyCode;
  symbol: string;
  title: string;
}

export const CURRENCIES: CurrencyInfo[] = [
  { code: 'RUB', symbol: '₽', title: 'RUB (₽)' },
  { code: 'GEL', symbol: '₾', title: 'GEL (₾)' },
  { code: 'USD', symbol: '$', title: 'USD ($)' },
  { code: 'UAH', symbol: '₴', title: 'UAH (₴)' },
];

export const DEFAULT_CURRENCY: CurrencyCode = 'RUB';

const BY_CODE = new Map<CurrencyCode, CurrencyInfo>(CURRENCIES.map((c) => [c.code, c]));

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && BY_CODE.has(value as CurrencyCode);
}

export function currencySymbol(code?: CurrencyCode | null): string {
  return (code && BY_CODE.get(code)?.symbol) || '₽';
}
