/**
 * Разбор списка клиентов из одного куска текста: строки заметок, таблица из Excel / CSV,
 * пересланные сообщения, vCard. Ничего не выбрасывается молча: непонятые строки возвращаются отдельно.
 */
import { draftFromContact } from './contactText';
import { capitalizeName, guessPersonName, nameKey, separateGluedWords, toNominative } from './personName';
import { findPhoneSpans, findPhones, formatPhone, normalizePhone, stripBidi } from './phone';
import { findUsernames, normalizeUsername } from './telegram';
import { parseVCards } from './vcard';
import { isFirstName, isPatronymic, looksLikeSurname } from './words';

export interface ParsedClient {
  /** Пустая строка — в тексте есть только номер или username. */
  name: string;
  phone: string;
  telegram: string;
  notes: string;
}

export interface ParsedList {
  clients: ParsedClient[];
  /** Строки, в которых клиента найти не удалось. */
  skipped: string[];
  /** Сколько повторов внутри самого текста объединено. */
  merged: number;
  /** Разные имена с одним номером или username объединены — мастеру стоит проверить. */
  shared: SharedContact[];
}

export interface SharedContact {
  kept: string;
  other: string;
  contact: string;
}

interface Entry extends ParsedClient {
  source: string;
  /** Номер «абзаца»: склеивать можно только соседние строки одного абзаца. */
  block: number;
  /** Строка начиналась с подписи «Телефон:», «Telegram:» и т. п. */
  labelled: boolean;
}

const EMOJI = /[⌀-⏿☀-➿⬀-⯿️‍⃣\u{1F000}-\u{1FAFF}]/gu;
const CHAT_PREFIX =
  /^\s*\[?\d{1,2}[./]\d{1,2}[./]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\]?\s*(?:[-–—]\s*)?(?:([^:\n]{1,40}):(?:\s+|$))?/;
/** Нумерация и маркеры списка в начале строки (но не начало номера телефона). */
const BULLET = /^\s*(?:\d{1,4}\s*[.)](?=\s*(?:\p{L}|\+|\d{10}|[78][\s(-]))|[•·▪◦●‣*>–—-]+(?=\s*\S)|№\s*\d+[.)]?)\s*/u;
const FIELD_LABEL =
  /(?<!\p{L})(?:тел(?:ефона?)?|моб(?:ильный)?|сот(?:овый)?|номер(?: телефона)?|контакт(?:ы)?|клиентка?|имя|фио|ватсап|вотсап|вацап|whats\s?app|telegram|телеграмм?|тг|tg|viber|вайбер|инстаграм|instagram|инста|inst|phone|mobile|contact|client|name)(?!\p{L})\.?(?:\s*[:=])?/giu;
const STARTS_WITH_LABEL = /^\s*(?:тел(?:ефон)?|моб|номер|telegram|телеграмм?|тг|tg|phone|ватсап|whats\s?app|контакт)(?!\p{L})/iu;
const NAME_LABEL = /(?<!\p{L})(?:имя(?: клиента)?|фио|клиентка?|name|client)\s*[:=—–]\s*([^\n,;|:=]+)/iu;
const WHATSAPP = /(?:https?:\/\/)?(?:wa\.me\/|(?:api\.)?whatsapp\.com\/send\/?\?phone=)(?:\+|%2B)?(\d{8,15})\S*/gi;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const TELEGRAM_REF = /(?:tg:\/\/resolve\?domain=|(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\/)[A-Za-z0-9_]+\S*/gi;
const MENTION = /(?<![\p{L}\d_.@-])@[A-Za-z][A-Za-z0-9_.]{2,31}/gu;
const OTHER_LINK = /(?:https?:\/\/|www\.)\S+/gi;

/** Отделяет номер, написанный слитно с именем или подписью: «тел.8999…», «Анна89990001122». */
function separatePhones(text: string): string {
  return text.replace(/([\p{L}.:])(?=(?:\+\d|[78][\s(-]*\d{3}[\s)-]*\d{3}))/gu, '$1 ');
}

export function looksLikePerson(name: string): boolean {
  return name.split(' ').some((w) => isFirstName(w) || isPatronymic(w) || (w.length > 4 && looksLikeSurname(w)));
}

function tidyNotes(text: string): string {
  return text
    .replace(/\|/g, ',')
    .replace(/\(\s*\)/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/(?:\s*[,;:=]\s*|\s+[-–—]+\s+){2,}/g, ', ')
    .replace(/\s+([,;])/g, '$1')
    .replace(/^[\s,;:.=\-–—/\\]+|[\s,;:=\-–—/\\]+$/g, '')
    .replace(/^\((.*)\)$/, '$1');
}

const joinNotes = (...parts: string[]) =>
  [...new Set(parts.map((p) => p.trim()).filter((p) => /[\p{L}\d]/u.test(p)))].join(', ');

function removeFirst(text: string, fragment: string): string {
  const at = text.toLowerCase().indexOf(fragment.toLowerCase());
  return at < 0 ? text : `${text.slice(0, at)} | ${text.slice(at + fragment.length)}`;
}

/** Разбирает текст об одном человеке. */
function readSegment(segment: string, countryCode: string): ParsedClient & { nameOnlyClean: boolean } {
  const extra: string[] = [];
  let text = segment.replace(BULLET, '').replace(WHATSAPP, ' +$1 ').replace(EMOJI, ' ');
  for (const mail of text.match(EMAIL) ?? []) extra.push(mail);
  text = text.replace(EMAIL, ' | ');
  const telegram = findUsernames(text)[0] ?? '';
  // Другие «@ник» (например, из Instagram) и ссылки на второй Telegram не теряются — уходят в заметки.
  for (const ref of [...(text.match(MENTION) ?? []), ...(text.match(TELEGRAM_REF) ?? [])]) {
    if (!telegram || !ref.toLowerCase().includes(telegram.toLowerCase())) extra.push(ref);
  }
  text = text.replace(TELEGRAM_REF, ' | ').replace(MENTION, ' | ');
  for (const link of text.match(OTHER_LINK) ?? []) extra.push(link);
  text = separatePhones(separateGluedWords(text.replace(OTHER_LINK, ' | ')));

  const spans = findPhoneSpans(text, countryCode);
  const phones = [...new Set(spans.map((s) => s.phone))];
  for (const span of [...spans].reverse()) text = `${text.slice(0, span.start)} | ${text.slice(span.end)}`;

  const labelled = NAME_LABEL.exec(text);
  const fromLabel = labelled ? guessPersonName(labelled[1]!.replace(FIELD_LABEL, ' | ')).name : '';
  const cleaned = text.replace(FIELD_LABEL, ' | ');
  const guess = guessPersonName(cleaned);
  const written = fromLabel || guess.name;
  // «Записать Олю», «телефон Анны» — в карточку имя идёт в именительном падеже.
  const name = written ? toNominative(written, segment, false) : '';

  const leftover = written ? removeFirst(cleaned, written) : cleaned;
  const notes = joinNotes(
    tidyNotes(leftover),
    phones.length > 1 ? `ещё номер: ${phones.slice(1).map(formatPhone).join(', ')}` : '',
    ...extra,
  );
  const nameOnlyClean =
    name !== '' && !/\d/.test(segment) && !/[:?!]\s*$/.test(segment) && !notes && name.split(' ').length <= 3;
  return { name, phone: phones[0] ?? '', telegram, notes, nameOnlyClean };
}

const hasName = (text: string) => {
  const { name } = guessPersonName(text.replace(FIELD_LABEL, ' | ').replace(MENTION, ' | '));
  return name !== '' && (looksLikePerson(name) || /^[\p{Lu}ა-ჿ]/u.test(name.trim()));
};

/** «Анна 8999…, Мария 8999…» в одной строке → два куска. */
function splitPersons(line: string, countryCode: string): string[] {
  const text = separatePhones(line.replace(WHATSAPP, ' +$1 ').replace(EMOJI, ' '));
  const spans = findPhoneSpans(text, countryCode);
  if (spans.length < 2) return [line];
  const gap = (i: number) => text.slice(i === 0 ? 0 : spans[i - 1]!.end, i < spans.length ? spans[i]!.start : text.length);

  if (hasName(gap(0))) {
    // Имя стоит перед номером.
    const result: string[] = [];
    let current = text.slice(0, spans[0]!.end);
    for (let i = 1; i < spans.length; i += 1) {
      const piece = text.slice(spans[i - 1]!.end, spans[i]!.end);
      if (hasName(gap(i))) {
        result.push(current);
        current = piece;
      } else current += piece;
    }
    result.push(current + gap(spans.length));
    return result;
  }
  // Три и больше номеров без единого имени — это столбик номеров, склеенный в строку.
  const bare = spans.length > 2 && !Array.from({ length: spans.length + 1 }, (_, i) => i).some((i) => hasName(gap(i)));
  // Номер перед именем: делим, только если имя есть у каждого номера.
  if (!bare && !spans.every((_s, i) => hasName(gap(i + 1)))) return [line];
  return spans.map((span, i) => (i === 0 ? gap(0) : '') + text.slice(span.start, span.end) + gap(i + 1));
}

// ── Таблицы (CSV, вставка из Excel / Google Таблиц) ──────────────────────

type Column = 'full' | 'first' | 'middle' | 'last' | 'phone' | 'telegram' | 'notes' | 'skip' | 'other';

function columnRole(header: string): Column {
  const h = header.trim().toLowerCase().replace(/ё/g, 'е');
  if (!h) return 'skip';
  if (/(^|\s)(type|label|тип)$|yomi|photo|group membership|priority|sensitivity|gender|^labels$|^№$|^#$|^n$/.test(h)) return 'skip';
  if (/^(фамилия|last ?name|family ?name|surname)$/.test(h)) return 'last';
  if (/^(отчество|middle ?name|additional ?name)$/.test(h)) return 'middle';
  if (/^(first ?name|given ?name)$/.test(h)) return 'first';
  if (/^имя$/.test(h)) return 'first';
  if (/^(фио|ф\.? ?и\.? ?о\.?|клиенты?|клиентка|имя клиента|имя и фамилия|фамилия имя(?: отчество)?|name|full ?name|display ?name|contact ?name|client|контакт)$/.test(h)) {
    return 'full';
  }
  if (/telegram|телеграм|^тг$|^username$|никнейм/.test(h)) return 'telegram';
  if (/телефон|номер|phone|mobile|^моб|^тел\.?$|whatsapp|ватсап/.test(h)) return 'phone';
  if (/замет|коммент|примеч|note|услуг|описание/.test(h)) return 'notes';
  return 'other';
}

function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (char === delimiter) {
      rows[rows.length - 1]!.push(cell);
      cell = '';
    } else if (char === '\n') {
      rows[rows.length - 1]!.push(cell);
      cell = '';
      rows.push([]);
    } else cell += char;
  }
  rows[rows.length - 1]!.push(cell);
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

function detectTable(text: string): { delimiter: string; roles: Column[]; rows: string[][] } | null {
  const header = text.split('\n').find((l) => l.trim());
  if (!header || /\d{5,}/.test(header)) return null;
  for (const delimiter of ['\t', ';', ',', '|']) {
    if (!header.includes(delimiter)) continue;
    const roles = (parseCsv(header, delimiter)[0] ?? []).map(columnRole);
    const named = roles.some((r) => r === 'full' || r === 'first' || r === 'last');
    const reachable = roles.some((r) => r === 'phone' || r === 'telegram');
    if (!named || !reachable) continue;
    const rows = parseCsv(text, delimiter);
    // «Клиенты, телефоны» над обычным списком — не таблица: у таблицы строки тоже разделены.
    const body = rows.slice(1);
    if (body.filter((r) => r.length > 1).length * 2 >= body.length) return { delimiter, roles, rows };
  }
  return null;
}

function readTable(table: NonNullable<ReturnType<typeof detectTable>>, countryCode: string) {
  const clients: ParsedClient[] = [];
  const skipped: string[] = [];
  const [headers = [], ...body] = table.rows;
  for (const row of body) {
    const pick = (role: Column) => row.filter((cell, i) => table.roles[i] === role && cell);
    const full = pick('full')[0] ?? '';
    const rawName = full || [...pick('first'), ...pick('middle'), ...pick('last')].join(' ');
    const name = rawName
      .replace(EMOJI, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => (w === w.toLowerCase() || (w.length > 2 && w === w.toUpperCase()) ? capitalizeName(w) : w))
      .join(' ');
    const phones: string[] = [];
    const notes: string[] = [];
    for (const cell of pick('phone')) {
      for (const part of cell.split(/:::|[,;/\n]| или /)) {
        if (!part.trim()) continue;
        const found = normalizePhone(part, countryCode) ?? findPhones(part, countryCode)[0] ?? null;
        if (!found) notes.push(part.trim());
        else if (!phones.includes(found)) phones.push(found);
      }
    }
    let telegram = '';
    for (const cell of pick('telegram')) {
      const found = normalizeUsername(cell) ?? findUsernames(cell)[0] ?? '';
      if (!telegram && found) telegram = found;
      else if (!found) notes.push(cell);
    }
    row.forEach((cell, i) => {
      const role = table.roles[i];
      if (!cell) return;
      if (role === 'notes') notes.push(cell);
      else if (role === 'other' || role === undefined) notes.push(headers[i] ? `${headers[i]}: ${cell}` : cell);
    });
    if (phones.length > 1) notes.push(`ещё номер: ${phones.slice(1).map(formatPhone).join(', ')}`);
    if (!name && !phones.length && !telegram) skipped.push(row.filter(Boolean).join(' '));
    else clients.push({ name, phone: phones[0] ?? '', telegram, notes: joinNotes(...notes) });
  }
  return { clients, skipped };
}

// ── Произвольные строки ───────────────────────────────────────────────

function readLines(text: string, countryCode: string): { clients: Entry[]; skipped: string[] } {
  const entries: (Entry & { clean: boolean })[] = [];
  const skipped: string[] = [];
  let block = 0;

  for (const raw of text.split('\n')) {
    // Пустые строки и разделители («-----», «***», одни значки) клиентов не содержат.
    if (!/[\p{L}\d]/u.test(raw)) {
      block += 1;
      continue;
    }
    const chat = CHAT_PREFIX.exec(raw);
    const line = chat ? raw.slice(chat[0].length) : raw;
    const sender = chat?.[1]?.trim() ?? '';
    if (!line.trim()) continue;

    // «Анна, Мария, Ольга» — несколько имён без номеров.
    const listed = line.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
    const namesOnly =
      listed.length > 1 && listed.every((p) => /^\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)?$/u.test(p) && looksLikePerson(p));
    const segments = namesOnly ? listed : splitPersons(line, countryCode);

    for (const segment of segments) {
      const parsed = readSegment(segment, countryCode);
      const reachable = parsed.phone !== '' || parsed.telegram !== '';
      // Имя отправителя пересланного сообщения, если в самом тексте имени нет.
      if (!parsed.name && reachable && sender) parsed.name = guessPersonName(sender).name;
      if (!reachable && !parsed.nameOnlyClean) {
        skipped.push(raw.trim());
        continue;
      }
      entries.push({
        name: parsed.name,
        phone: parsed.phone,
        telegram: parsed.telegram,
        notes: parsed.notes,
        source: raw.trim(),
        block,
        labelled: STARTS_WITH_LABEL.test(segment),
        clean: parsed.nameOnlyClean,
      });
    }
  }

  // Склейка «имя на одной строке, номер на следующей» и наоборот.
  const isContactOnly = (e: Entry) => !e.name && (e.phone !== '' || e.telegram !== '');
  const isNameOnly = (e: Entry) => e.name !== '' && !e.phone && !e.telegram;
  const joined: (Entry & { clean: boolean; wasNameOnly?: boolean })[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const previous = joined[joined.length - 1];
    if (previous && previous.block === entry.block && isContactOnly(entry) && previous.name) {
      const fits = (!entry.phone || !previous.phone) && (!entry.telegram || !previous.telegram);
      if (fits && (isNameOnly(previous) || previous.wasNameOnly && entry.labelled || entry.labelled)) {
        previous.wasNameOnly = previous.wasNameOnly || isNameOnly(previous);
        previous.phone ||= entry.phone;
        previous.telegram ||= entry.telegram;
        previous.notes = joinNotes(previous.notes, entry.notes);
        continue;
      }
    }
    const next = entries[i + 1];
    const after = entries[i + 2];
    if (
      isContactOnly(entry) && next && next.block === entry.block && isNameOnly(next) &&
      !(after && after.block === next.block && isContactOnly(after))
    ) {
      joined.push({ ...entry, name: next.name, notes: joinNotes(entry.notes, next.notes) });
      i += 1;
      continue;
    }
    joined.push({ ...entry });
  }

  const clients = joined.filter((entry) => {
    // Одинокое слово с заглавной буквы без номера — человек, только если это похоже на имя.
    if (!isNameOnly(entry) || looksLikePerson(entry.name)) return true;
    skipped.push(entry.source);
    return false;
  });
  return { clients, skipped };
}

/** Объединяет повторы одного человека внутри списка. */
export function mergeParsed(list: ParsedClient[]): { clients: ParsedClient[]; merged: number; shared: SharedContact[] } {
  const clients: ParsedClient[] = [];
  const shared: SharedContact[] = [];
  const byPhone = new Map<string, ParsedClient>();
  const byTelegram = new Map<string, ParsedClient>();
  const byName = new Map<string, ParsedClient[]>();
  let merged = 0;
  // Сначала записи с контактами: к ним потом присоединяются одиночные имена.
  const ordered = list
    .map((c, order) => ({ c, order }))
    .sort((a, b) => Number(!(a.c.phone || a.c.telegram)) - Number(!(b.c.phone || b.c.telegram)) || a.order - b.order);
  const position = new Map<ParsedClient, number>();

  for (const { c, order } of ordered) {
    const key = nameKey(c.name);
    let same = (c.phone && byPhone.get(c.phone)) || null;
    if (!same && c.telegram) {
      const found = byTelegram.get(c.telegram.toLowerCase());
      if (found && (!c.phone || !found.phone)) same = found;
    }
    if (!same && !c.phone && !c.telegram && key) {
      const namesakes = byName.get(key) ?? [];
      if (namesakes.length === 1) same = namesakes[0]!;
    }
    if (same) {
      merged += 1;
      const otherName = c.name && same.name && nameKey(same.name) !== key ? `также: ${c.name}` : '';
      // «Анна» и «Анна Петрова» — один человек; «Анна» и «Катя» с одним номером стоит перепроверить.
      const words = nameKey(same.name).split(' ');
      if (otherName && !key.split(' ').some((w) => words.includes(w))) {
        shared.push({ kept: same.name, other: c.name, contact: c.phone ? formatPhone(c.phone) : `@${c.telegram}` });
      }
      same.name ||= c.name;
      same.phone ||= c.phone;
      same.telegram ||= c.telegram;
      same.notes = joinNotes(same.notes, c.notes, otherName);
    } else {
      same = { name: c.name, phone: c.phone, telegram: c.telegram, notes: c.notes };
      clients.push(same);
      position.set(same, order);
      if (key) byName.set(key, [...(byName.get(key) ?? []), same]);
    }
    if (same.phone) byPhone.set(same.phone, same);
    if (same.telegram) byTelegram.set(same.telegram.toLowerCase(), same);
  }
  clients.sort((a, b) => position.get(a)! - position.get(b)!);
  return { clients, merged, shared };
}

export function parseClientList(text: string, countryCode = '+7'): ParsedList {
  let source = stripBidi(text).replace(/\r\n?/g, '\n').replace(/[   ]/g, ' ').replace(/^﻿/, '');
  const found: ParsedClient[] = [];
  const skipped: string[] = [];

  const cards = source.match(/BEGIN:VCARD[\s\S]*?END:VCARD/gi) ?? [];
  if (cards.length) {
    for (const card of cards) {
      const contact = parseVCards(card)[0];
      if (!contact) {
        skipped.push('Пустая карточка контакта');
        continue;
      }
      const draft = draftFromContact(contact, countryCode);
      const rest = draft.phones.slice(1).map(formatPhone);
      const unread = draft.phones.length ? '' : contact.phones.join(', ');
      found.push({
        name: draft.name,
        phone: draft.phone,
        telegram: draft.telegram,
        notes: joinNotes(rest.length ? `ещё номер: ${rest.join(', ')}` : '', unread),
      });
    }
    source = source.replace(/BEGIN:VCARD[\s\S]*?END:VCARD/gi, '\n\n');
  }

  const table = detectTable(source);
  const part = table ? readTable(table, countryCode) : readLines(source, countryCode);
  found.push(...part.clients);
  skipped.push(...part.skipped);
  return { ...mergeParsed(found), skipped };
}
