/** Достаёт имя, телефон и username из текста: «Поделиться», буфер обмена, vCard, контакт телефона. */
import { findPhones, normalizePhone } from './phone';
import { findUsernames } from './telegram';
import { looksLikeVCard, parseVCards } from './vcard';

export interface ContactDraft {
  name: string;
  phone: string;
  telegram: string;
  /** Все найденные номера — если их несколько, мастер выбирает нужный. */
  phones: string[];
}

export const EMPTY_DRAFT: ContactDraft = { name: '', phone: '', telegram: '', phones: [] };

export function isEmptyDraft(draft: ContactDraft): boolean {
  return !draft.name && !draft.phone && !draft.telegram;
}

/** Контакт с номерами в исходном виде → черновик с нормализованными номерами. */
export function draftFromContact(
  contact: { name: string; phones: string[]; telegram?: string },
  countryCode = '+7',
): ContactDraft {
  const phones: string[] = [];
  for (const raw of contact.phones) {
    const phone = normalizePhone(raw, countryCode);
    if (phone && !phones.includes(phone)) phones.push(phone);
  }
  return { name: contact.name.trim(), phone: phones[0] ?? '', telegram: contact.telegram ?? '', phones };
}

const STOP_WORDS = new Set([
  'здравствуйте', 'привет', 'добрый', 'доброе', 'день', 'вечер', 'утро', 'запишите', 'записаться',
  'запись', 'хочу', 'можно', 'спасибо', 'да', 'нет', 'пожалуйста', 'мой', 'моя', 'номер', 'на', 'в',
  'меня', 'зовут', 'это', 'телефон', 'тел', 'моб', 'мобильный', 'контакт', 'клиент', 'клиентка',
  'имя', 'фио', 'ватсап', 'вотсап', 'вацап', 'whatsapp', 'telegram', 'телеграм', 'телеграмм', 'тг',
  'viber', 'вайбер', 'phone', 'mobile', 'name', 'hello', 'hi', 'contact', 'tg', 'сегодня', 'завтра',
  'маникюр', 'педикюр', 'стрижка', 'услуга',
]);

const LABELS =
  /(?<!\p{L})(?:тел(?:ефон)?|моб(?:ильный)?|номер|контакт|клиентка?|имя|фио|ватсап|вотсап|вацап|whats\s?app|telegram|телеграмм?|тг|tg|viber|вайбер|phone|mobile|contact|name)(?!\p{L})\.?\s*[:=—–-]?/giu;

const NAME_WORD = /^\p{Lu}[\p{L}'’.-]*$/u;

function asName(candidate: string): string {
  const words = candidate.trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 3) return '';
  if (!words.every((w) => NAME_WORD.test(w) && !STOP_WORDS.has(w.toLowerCase().replace(/\.$/, '')))) return '';
  const name = words.join(' ').replace(/[.-]+$/, '');
  return name.length >= 2 && name.length <= 60 ? name : '';
}

function guessName(text: string): string {
  const labelled = /(?<!\p{L})(?:имя|фио|name|клиентка?)\s*[:=—–-]\s*([^\n,;|+\d@]+)/iu.exec(text);
  if (labelled) {
    const words = labelled[1]!.trim().split(/\s+/).slice(0, 3).join(' ').replace(/[.\s]+$/, '');
    if (words) return words;
  }
  const introduced = /(?:[Мм]еня зовут|(?<!\p{L})[Ээ]то)\s+(\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)?)/u.exec(text);
  if (introduced) {
    const name = asName(introduced[1]!);
    if (name) return name;
  }
  const cleaned = text
    .replace(/\b(?:https?:\/\/|tg:\/\/|www\.)\S+/gi, '\n')
    .replace(/\b(?:t\.me|wa\.me)\/\S+/gi, '\n')
    .replace(/\S*@\S+/g, '\n')
    .replace(LABELS, '\n')
    .replace(/\+?\(?\d[\d\s().-]*/g, '\n');
  for (const part of cleaned.split(/[\n,;:|/—–()<>"«»!?]+/)) {
    const name = asName(part.replace(/^[\s.-]+|[\s-]+$/g, ''));
    if (name) return name;
  }
  return '';
}

export function extractContact(text: string, countryCode = '+7'): ContactDraft {
  const source = text.trim();
  if (!source) return { ...EMPTY_DRAFT, phones: [] };
  if (looksLikeVCard(source)) {
    const card = parseVCards(source)[0];
    return card ? draftFromContact(card, countryCode) : { ...EMPTY_DRAFT, phones: [] };
  }
  const phones = findPhones(source, countryCode);
  const telegram = findUsernames(source)[0] ?? '';
  return { name: guessName(source), phone: phones[0] ?? '', telegram, phones };
}
