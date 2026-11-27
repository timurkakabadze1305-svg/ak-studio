/**
 * Форматирование дат на русском без Intl: результат одинаков на Android и iOS.
 * Все вычисления — в местном времени устройства (переходы на летнее время учитываются Date).
 */

export const MONTHS_GENITIVE = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
] as const;

export const MONTHS_NOMINATIVE = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
] as const;

/** Индекс — Date.getDay() (0 — воскресенье). */
export const WEEKDAYS_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'] as const;

const pad = (n: number) => String(n).padStart(2, '0');

export function formatTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDate(date: Date): string {
  return `${date.getDate()} ${MONTHS_GENITIVE[date.getMonth()]}`;
}

export function formatDateWithWeekday(date: Date, now?: Date): string {
  const year = now && now.getFullYear() !== date.getFullYear() ? ` ${date.getFullYear()}` : '';
  return `${WEEKDAYS_SHORT[date.getDay()]}, ${formatDate(date)}${year}`;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  const result = new Date(date.getTime());
  result.setDate(result.getDate() + days);
  return result;
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Понедельник той недели, в которую входит дата. */
export function startOfWeek(date: Date): Date {
  const day = startOfDay(date);
  const shift = (day.getDay() + 6) % 7;
  return addDays(day, -shift);
}

/** «сегодня», «завтра» или «28 ноября» относительно опорного момента. */
export function relativeDay(date: Date, reference: Date): string {
  if (isSameDay(date, reference)) return 'сегодня';
  if (isSameDay(date, addDays(reference, 1))) return 'завтра';
  return formatDate(date);
}

/** Минуты от начала суток для строки «ЧЧ:ММ» (также «9.30», «0930», «9»). null — строка неверна. */
export function parseTime(value: string): number | null {
  const text = value.trim();
  const match = /^(\d{1,2})(?:[:.\s-]?(\d{2}))?$/.exec(text);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = match[2] === undefined ? 0 : Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function minutesToTime(total: number): string {
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/** Дата того же дня с заданным временем в минутах от полуночи. */
export function atMinutes(day: Date, minutes: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minutes / 60), minutes % 60);
}

export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = Math.abs(n) % 10;
  const mod100 = Math.abs(n) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** «1 ч 30 мин», «1 день». */
export function formatDuration(minutes: number): string {
  if (minutes > 0 && minutes % (24 * 60) === 0) {
    const days = minutes / (24 * 60);
    return `${days} ${plural(days, 'день', 'дня', 'дней')}`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} мин`;
  return rest ? `${hours} ч ${rest} мин` : `${hours} ч`;
}
