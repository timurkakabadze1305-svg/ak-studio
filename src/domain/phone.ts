/** Разбор и нормализация телефонных номеров. Хранение — в международном формате. */

const MIN_DIGITS = 8;
const MAX_DIGITS = 15;

/** Невидимые знаки направления текста: их добавляют «Контакты» и мессенджеры при копировании. */
const BIDI_MARKS = /[‎‏‪-‮⁦-⁩]/g;
/** Цифры и разделители: любые пробелы, скобки, точки, дефисы и тире. */
const PHONE_CHARS = /^[+\d\s().\-‐-―−]+$/;

function countryDigits(countryCode: string): string {
  return countryCode.replace(/\D/g, '') || '7';
}

function finalize(digits: string): string | null {
  if (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) return null;
  if (digits.startsWith('0')) return null;
  // Номера зоны +7 (Россия, Казахстан) всегда состоят из 11 цифр.
  if (digits.startsWith('7') && digits.length !== 11) return null;
  return `+${digits}`;
}

/** Коды соседних стран и полная длина номера: так его пишут и без «+». */
const FOREIGN: Record<string, number> = {
  '373': 11, '374': 11, '993': 11,
  '375': 12, '380': 12, '972': 12, '992': 12, '994': 12, '995': 12, '996': 12, '998': 12,
};

const isForeign = (digits: string) => FOREIGN[digits.slice(0, 3)] === digits.length;

/** Мобильные коды Казахстана, которые часто пишут без «+7» и без восьмёрки. */
const KAZAKH_MOBILE = /^7(?:0[0-8]|47|7[15-8])\d{7}$/;

/**
 * Номер зоны +7, набранный без «+». Неполный номер лучше не принять вовсе, чем сохранить чужой:
 * «8 912 345-67-8» — это восьмёрка и девять цифр, а не номер +7 891…
 */
function finalizeSeven(text: string, digits: string): string | null {
  if (digits.length === 10) {
    if (/^[78]9/.test(digits) || /^\(?[78][\s(.\-‐-―−]/.test(text)) return null;
    return /^[3-9]/.test(digits) ? finalize(`7${digits}`) : null;
  }
  if (digits.length === 11 && /^[78]/.test(digits)) {
    // Кодов, начинающихся с 0–2, в зоне +7 нет: «8 029…» — это местный набор другой страны.
    return /^.[3-9]/.test(digits) ? finalize(`7${digits.slice(1)}`) : null;
  }
  if (digits.length >= 11 && !/^[78]/.test(digits)) return finalize(digits);
  return null;
}

/**
 * Приводит номер к виду «+79123456789». Возвращает null, если это не похоже на номер.
 * @param countryCode код страны для номеров без «+», по умолчанию +7.
 */
export function normalizePhone(raw: string, countryCode = '+7'): string | null {
  let text = raw.replace(BIDI_MARKS, '').trim().replace(/^tel:/i, '');
  // Добавочный номер не входит в международный формат.
  text = text.split(/[,;]|\s*(?:доб\.?|ext\.?)\s*\d/i)[0]!.trim();
  if (!text || !PHONE_CHARS.test(text)) return null;

  const compact = text.replace(/[^\d+]/g, '');
  if (compact.lastIndexOf('+') > 0) return null;
  const hasPlus = compact.startsWith('+');
  const digits = compact.replace(/\+/g, '');
  if (hasPlus) return finalize(digits);
  if (digits.startsWith('00') && digits.length >= 10) return finalize(digits.slice(2));

  const cc = countryDigits(countryCode);
  if (cc === '7') return finalizeSeven(text, digits);
  if (digits.startsWith(cc) && digits.length >= 11) return finalize(digits);
  if (digits.startsWith('0')) return finalize(cc + digits.slice(1));
  if (digits.length >= 7) return finalize(cc + digits);
  return null;
}

/** «+7 912 345-67-89» для номеров зоны +7, остальные — как есть. */
export function formatPhone(phone: string): string {
  const match = /^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(phone);
  return match ? `+7 ${match[1]} ${match[2]}-${match[3]}-${match[4]}` : phone;
}

export function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}

const WHATSAPP_LINK = /(?:wa\.me\/|whatsapp\.com\/send\/?\?(?:[^\s]*&)?phone=)(?:\+|%2B)?(\d{8,15})/gi;
/**
 * Номер отделён от соседнего текста или написан слитно с ним («Анна8999…», «т.8999…», «…05/8999…»):
 * слитно — только если он начинается как настоящий («+…», «8 999», «7(999»).
 */
const PHONE_CANDIDATE =
  /(?:(?<![\p{L}\d_@/=.])|(?<=[\p{L}_/.:=])(?=\+\d|[78][\s(.\-]*\d{3}[\s).\-]*\d{3}))(\+?[(]?\d[\d \t   ().\-‐-―−]{5,}\d)(?![\d_])/gu;

export interface PhoneSpan {
  phone: string;
  /** Границы номера в переданном тексте. */
  start: number;
  end: number;
}

function readCandidate(candidate: string, countryCode: string): string | null {
  const digits = candidate.replace(/\D/g, '');
  const hasPlus = candidate.startsWith('+');
  if (!hasPlus && countryDigits(countryCode) === '7') {
    const plausible =
      (digits.length === 11 && /^[78]/.test(digits)) ||
      (digits.length === 10 && (/^[3489]/.test(digits) || KAZAKH_MOBILE.test(digits))) ||
      (digits.length >= 12 && digits.startsWith('00')) ||
      isForeign(digits);
    if (!plausible) return null;
  }
  return normalizePhone(candidate, countryCode);
}

const digitCount = (text: string) => text.replace(/\D/g, '').length;
/** Рядом не должно оставаться пары лишних цифр: иначе это обрезок опечатки, а не отдельный номер. */
const isSeparate = (leftover: number) => leftover === 0 || leftover >= 4;

/** «89990001111 2000» или два номера подряд: берём самые длинные правдоподобные куски. */
function splitCandidate(candidate: string, offset: number, countryCode: string): PhoneSpan[] {
  const groups = [...candidate.matchAll(/\S+/g)];
  const result: PhoneSpan[] = [];
  let taken = 0;
  for (let i = 0; i < groups.length; i += 1) {
    // Один номер не занимает больше восьми кусков — без этого предела длинная строка цифр подвесила бы разбор.
    for (let j = Math.min(groups.length - 1, i + 7); j >= i; j -= 1) {
      const start = groups[i]!.index!;
      const end = groups[j]!.index! + groups[j]![0].length;
      const part = candidate.slice(start, end);
      const limit = /^(?:\+7|[78])/.test(part) ? 11 : 15;
      if (part.replace(/\D/g, '').length > limit || !/^[+(]?\d/.test(part)) continue;
      const phone = readCandidate(part, countryCode);
      if (!phone) continue;
      // Номер без «+» и восьмёрки внутри длинной строки цифр берётся, только если стоит особняком.
      const bare = !/^[+(]?(?:\+|[78])|^00/.test(part) && countryDigits(countryCode) === '7';
      if (bare && !(isSeparate(digitCount(candidate.slice(taken, start))) && isSeparate(digitCount(candidate.slice(end))))) {
        continue;
      }
      result.push({ phone, start: offset + start, end: offset + end });
      taken = end;
      i = j;
      break;
    }
  }
  return result;
}

/** Буква «О» вместо нуля рядом с цифрами — частая опечатка («8 999 111-22-О8»). */
function fixLetterZero(text: string): string {
  let result = text;
  for (let previous = ''; previous !== result; ) {
    previous = result;
    result = result.replace(/(?<=\d)[OОoо](?![\p{L}])|(?<![\p{L}])[OОoо](?=\d)/gu, '0');
  }
  return result;
}

/** Скрывает то, что номером не является. Длина строки не меняется, чтобы положения не сдвигались. */
function maskNotPhones(text: string): string {
  const mask = (match: string) => '|'.repeat(match.length);
  return fixLetterZero(
    text
      .replace(/\b(?:https?:\/\/|www\.)\S+/gi, mask)
      // Ссылки без «https://» («vk.com/id…») — кроме wa.me, где в адресе и есть номер.
      .replace(/\b(?!wa\.me)[\w-]+\.(?:com|ru|net|org)\/\S*/gi, mask)
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, mask)
      .replace(/@[A-Za-z][\w.]*/g, mask)
      // «заказ №4567…», «ИНН 7701…» — номера документов, а не телефоны.
      .replace(/(?:[№#]|(?<![\p{L}])(?:инн|id))\s*:?\s*(?![78])\d+|(?<![\p{L}])инн\s*:?\s*\d+/giu, mask)
      // даты и время не должны склеиваться в «номер»
      .replace(/\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b/g, mask)
      .replace(/\b\d{1,2}:\d{2}\b/g, mask),
  );
}

/** Номера в тексте вместе с их положением. Ссылки, даты и время номерами не считаются. */
export function findPhoneSpans(text: string, countryCode = '+7'): PhoneSpan[] {
  const cleaned = maskNotPhones(text);
  const result: PhoneSpan[] = [];
  for (const match of cleaned.matchAll(PHONE_CANDIDATE)) {
    let candidate = match[1]!;
    const start = match.index!;
    // «8999…Мария» — номер, а «12345678кг» — нет: слитно с буквой принимается только полный номер.
    // Иначе кусок, прилипший к слову («… 1500р»), отбрасывается.
    if (/\p{L}/u.test(cleaned.charAt(start + candidate.length)) && !/^(?:\+|(?:\D*\d){11}\D*$)/.test(candidate)) {
      candidate = /^(.*\d)\s/s.exec(candidate)?.[1] ?? '';
      if (!candidate) continue;
    }
    const phone = readCandidate(candidate, countryCode);
    if (phone) result.push({ phone, start, end: start + candidate.length });
    else result.push(...splitCandidate(candidate, start, countryCode));
  }
  return result;
}

/** В тексте есть длинный набор цифр, но номером он не распознан: неполный или с лишней цифрой. */
export function hasUnreadNumber(text: string, countryCode = '+7'): boolean {
  if (findPhoneSpans(text, countryCode).length) return false;
  return (maskNotPhones(text).match(/\d[\d\s().\-‐-―−]*\d/g) ?? []).some((run) => digitCount(run) >= 7);
}

/** Находит все телефонные номера в произвольном тексте (без дубликатов, в порядке появления). */
export function findPhones(text: string, countryCode = '+7'): string[] {
  const found: string[] = [];
  const add = (value: string | null) => {
    if (value && !found.includes(value)) found.push(value);
  };

  for (const match of text.matchAll(WHATSAPP_LINK)) add(finalize(match[1]!));
  for (const span of findPhoneSpans(stripBidi(text), countryCode)) add(span.phone);
  return found;
}

export function stripBidi(text: string): string {
  return text.replace(BIDI_MARKS, '');
}
