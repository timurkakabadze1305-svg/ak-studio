/**
 * Разбор vCard 2.1 / 3.0 / 4.0 — так мессенджеры и приложение «Контакты» передают контакт через «Поделиться».
 */
import { findUsernames, normalizeUsername } from './telegram';

export interface VCardContact {
  name: string;
  /** Номера в исходном виде; предпочтительные (PREF, мобильные) — первыми. */
  phones: string[];
  telegram: string;
}

export function looksLikeVCard(text: string): boolean {
  return /BEGIN:VCARD/i.test(text);
}

/** Склеивает перенесённые строки (RFC 6350 и мягкие переносы quoted-printable). */
function unfold(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const result: string[] = [];
  for (const line of lines) {
    const previous = result.length ? result[result.length - 1]! : null;
    if (previous !== null && /QUOTED-PRINTABLE/i.test(previous.split(':')[0]!) && previous.endsWith('=')) {
      result[result.length - 1] = previous.slice(0, -1) + line.replace(/^[ \t]/, '');
    } else if (previous !== null && /^[ \t]/.test(line)) {
      result[result.length - 1] = previous + line.slice(1);
    } else {
      result.push(line);
    }
  }
  return result;
}

function decodeQuotedPrintable(value: string): string {
  const encoded = value.replace(/=([0-9A-Fa-f]{2})|[^=]+|=/g, (chunk, hex: string | undefined) =>
    hex ? `%${hex}` : encodeURIComponent(chunk),
  );
  try {
    return decodeURIComponent(encoded);
  } catch {
    // Не UTF-8 (старые телефоны): лучше вернуть исходную строку, чем упасть.
    return value;
  }
}

/** Делит значение по неэкранированному разделителю и снимает экранирование. */
function splitValue(value: string, separator: ';' | null): string[] {
  const parts: string[] = [''];
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i]!;
    if (char === '\\' && i + 1 < value.length) {
      const next = value[i + 1]!;
      parts[parts.length - 1] += next === 'n' || next === 'N' ? ' ' : next;
      i += 1;
    } else if (separator && char === separator) {
      parts.push('');
    } else {
      parts[parts.length - 1] += char;
    }
  }
  return parts.map((p) => p.trim());
}

interface Draft {
  fn: string;
  n: string;
  org: string;
  phones: { value: string; weight: number; order: number }[];
  telegram: string;
}

function emptyDraft(): Draft {
  return { fn: '', n: '', org: '', phones: [], telegram: '' };
}

export function parseVCards(text: string): VCardContact[] {
  const contacts: VCardContact[] = [];
  let draft: Draft | null = null;

  const finish = () => {
    if (!draft) return;
    const phones = draft.phones
      .sort((a, b) => b.weight - a.weight || a.order - b.order)
      .map((p) => p.value);
    const name = draft.fn || draft.n || draft.org;
    if (name || phones.length || draft.telegram) {
      contacts.push({ name, phones: [...new Set(phones)], telegram: draft.telegram });
    }
    draft = null;
  };

  for (const line of unfold(text)) {
    if (/^\s*BEGIN:VCARD/i.test(line)) {
      finish();
      draft = emptyDraft();
      continue;
    }
    if (/^\s*END:VCARD/i.test(line)) {
      finish();
      continue;
    }
    if (!draft) continue;
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const [rawKey, ...params] = line.slice(0, colon).split(';');
    const key = rawKey!.trim().replace(/^[\w-]+\./, '').toUpperCase();
    const paramText = params.join(';').toUpperCase();
    let value = line.slice(colon + 1);
    if (paramText.includes('QUOTED-PRINTABLE')) value = decodeQuotedPrintable(value);

    if (key === 'FN') {
      draft.fn = splitValue(value, null)[0]!;
    } else if (key === 'N') {
      const [family = '', given = '', middle = ''] = splitValue(value, ';');
      draft.n = [given, middle, family].filter(Boolean).join(' ');
    } else if (key === 'ORG') {
      draft.org = splitValue(value, ';').filter(Boolean).join(', ');
    } else if (key === 'TEL') {
      const phone = value.trim().replace(/^tel:/i, '');
      if (!phone) continue;
      let weight = 0;
      if (/PREF/.test(paramText)) weight += 2;
      if (/CELL|MOBILE|IPHONE|WAID/.test(paramText)) weight += 1;
      if (/FAX/.test(paramText)) weight -= 5;
      draft.phones.push({ value: phone, weight, order: draft.phones.length });
    } else if (key === 'URL' || key === 'IMPP' || key === 'X-SOCIALPROFILE' || key === 'X-TELEGRAM' || key === 'NOTE') {
      if (draft.telegram) continue;
      const clean = splitValue(value, null)[0]!;
      const fromText = findUsernames(clean)[0];
      if (fromText) draft.telegram = fromText;
      else if (key === 'X-TELEGRAM' || (paramText.includes('TELEGRAM') && key !== 'NOTE')) {
        draft.telegram = normalizeUsername(clean.replace(/^(?:x-apple|telegram):/i, '')) ?? '';
      }
    }
  }
  finish();
  return contacts;
}
