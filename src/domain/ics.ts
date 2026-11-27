/**
 * Разбор календаря iCalendar (.ics, RFC 5545): события, часовые пояса, повторы, исключения и переносы.
 * Работает без сторонних библиотек, одинаково в браузере и на телефоне.
 */
import { hashString } from './id';

interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 'utc', 'local' (без пояса) или идентификатор TZID. */
  zone: string;
  dateOnly: boolean;
}

interface Property {
  name: string;
  params: Record<string, string>;
  value: string;
}

interface ZonePart {
  offsetMin: number;
  /** Месяц и «какое воскресенье» перехода, если заданы правилом. */
  month: number;
  weekday: number;
  nth: number;
}

interface RawEvent {
  uid: string;
  summary: string;
  description: string;
  start: Wall;
  end: Wall | null;
  durationMs: number | null;
  rule: Record<string, string> | null;
  extra: Wall[];
  excluded: Wall[];
  recurrenceId: Wall | null;
  cancelled: boolean;
  tentative: boolean;
  attendee: string;
}

export interface IcsCalendar {
  name: string;
  events: RawEvent[];
  zones: Map<string, ZonePart[]>;
  /** События без понятной даты начала или оборванные: перенести их нельзя, но мастер должен об этом знать. */
  broken: number;
}

export interface Occurrence {
  /** Устойчивый ключ: UID, а для повторов — ещё и исходное время повтора. */
  key: string;
  summary: string;
  description: string;
  start: Date;
  end: Date;
  /** Событие на весь день или длиннее 20 часов. */
  allDay: boolean;
  cancelled: boolean;
  /** STATUS:TENTATIVE или неподтверждённый участник (PARTSTAT=TENTATIVE). */
  tentative?: boolean;
  /** Имя участника (ATTENDEE;CN=...), если указано и не совпадает с email. */
  attendee?: string;
}

const MAX_ITERATIONS = 40_000;
const MAX_PER_EVENT = 1500;
const DAY = 86_400_000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** Целый календарь или вставленный фрагмент с событиями. */
export function looksLikeCalendar(text: string): boolean {
  return /BEGIN:V(?:CALENDAR|EVENT)/i.test(text);
}

/** Текст, скопированный из письма или мессенджера, бывает целиком сдвинут вправо — это не перенос строк. */
function dedent(text: string): string {
  const indent = /^([ \t]+)BEGIN:V(?:CALENDAR|EVENT)/im.exec(text)?.[1];
  if (!indent) return text;
  return text
    .split('\n')
    .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
    .join('\n');
}

function unfold(text: string): string[] {
  return dedent(text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')).replace(/\n[ \t]/g, '').split('\n');
}

function parseProperty(line: string): Property | null {
  // Двоеточие внутри кавычек параметра («TZID="…:…"») не разделяет имя и значение.
  const match = /^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^";:]*))*):(.*)$/.exec(line);
  if (!match) return null;
  const params: Record<string, string> = {};
  for (const p of match[2]!.matchAll(/;([A-Za-z0-9-]+)=(?:"([^"]*)"|([^";:]*))/g)) {
    params[p[1]!.toUpperCase()] = p[2] ?? p[3] ?? '';
  }
  return { name: match[1]!.toUpperCase(), params, value: match[3]! };
}

const unescapeText = (value: string) => value.replace(/\\([\\;,nN])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c));

function parseWall(value: string, params: Record<string, string>): Wall | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s, z] = match;
  return {
    year: Number(y),
    month: Number(mo),
    day: Number(d),
    hour: Number(h ?? 0),
    minute: Number(mi ?? 0),
    second: Number(s ?? 0),
    zone: z ? 'utc' : params.TZID || 'local',
    dateOnly: h === undefined,
  };
}

function parseDuration(value: string): number | null {
  const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, w, d, h, mi, s] = m.map((v) => Number(v ?? 0));
  return (w! * 7 + d!) * DAY + h! * 3_600_000 + mi! * 60_000 + s! * 1000;
}

function parseRule(value: string): Record<string, string> {
  const rule: Record<string, string> = {};
  for (const part of value.split(';')) {
    const [key, val] = part.split('=');
    if (key && val) rule[key.trim().toUpperCase()] = val.trim().toUpperCase();
  }
  return rule;
}

const parseOffset = (value: string): number => {
  const m = /^([+-])(\d{2})(\d{2})/.exec(value.trim());
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
};

export function parseIcs(text: string): IcsCalendar {
  const calendar: IcsCalendar = { name: '', events: [], zones: new Map(), broken: 0 };
  const stack: string[] = [];
  let event: Property[] | null = null;
  let zoneId = '';
  let zonePart: ZonePart | null = null;

  const finish = (properties: Property[]) => {
    const first = (name: string) => properties.find((p) => p.name === name);
    const startProperty = first('DTSTART');
    const start = startProperty ? parseWall(startProperty.value, startProperty.params) : null;
    if (!start) {
      calendar.broken += 1;
      return;
    }
    // Некоторые сервисы кладут номер или Telegram клиента в «Место»; адрес с другими словами не берётся.
    const location = unescapeText(first('LOCATION')?.value ?? '').trim();
    const phoneOnly = /^(?:тел\.?:?\s*)?\+?[\d\s().-]{10,20}$/i.test(location);
    const telegramOnly = /^(?:@[A-Za-z][A-Za-z0-9_]{3,31}|(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\/[A-Za-z0-9_]+)$/i.test(location);
    const description = unescapeText(first('DESCRIPTION')?.value ?? '').trim();
    const organizerCn = unescapeText(first('ORGANIZER')?.params.CN ?? '').trim().toLowerCase();
    const attendees = properties.filter((p) => p.name === 'ATTENDEE');
    let attendee = '';
    let hasTentativeAttendee = false;
    let hasAcceptedAttendee = false;
    for (const att of attendees) {
      const partstat = (att.params.PARTSTAT ?? '').toUpperCase();
      if (partstat === 'TENTATIVE') hasTentativeAttendee = true;
      if (partstat === 'ACCEPTED') hasAcceptedAttendee = true;
      if (!attendee) {
        const cn = unescapeText(att.params.CN ?? '').trim();
        if (cn && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cn) && cn.toLowerCase() !== organizerCn) {
          attendee = cn;
        }
      }
    }
    const status = first('STATUS')?.value.trim().toUpperCase() ?? '';
    const walls = (name: string) =>
      properties
        .filter((p) => p.name === name)
        .flatMap((p) => p.value.split(',').map((v) => parseWall(v.split('/')[0]!, p.params)))
        .filter((w): w is Wall => w !== null);
    const endProperty = first('DTEND');
    const recurrence = first('RECURRENCE-ID');
    const summary = unescapeText(first('SUMMARY')?.value ?? '').trim();
    calendar.events.push({
      uid: first('UID')?.value.trim() || `no-uid-${hashString(`${summary}|${startProperty!.value}`)}`,
      summary,
      description: phoneOnly || telegramOnly ? [description, location].filter(Boolean).join('\n') : description,
      start,
      end: endProperty ? parseWall(endProperty.value, endProperty.params) : null,
      durationMs: first('DURATION') ? parseDuration(first('DURATION')!.value) : null,
      rule: first('RRULE') ? parseRule(first('RRULE')!.value) : null,
      extra: walls('RDATE'),
      excluded: walls('EXDATE'),
      recurrenceId: recurrence ? parseWall(recurrence.value, recurrence.params) : null,
      cancelled: status === 'CANCELLED',
      tentative: status === 'TENTATIVE' || (hasTentativeAttendee && !hasAcceptedAttendee),
      attendee,
    });
  };

  for (const line of unfold(text)) {
    const property = parseProperty(line);
    if (!property) continue;
    const { name, value } = property;
    if (name === 'BEGIN') {
      const component = value.trim().toUpperCase();
      if (component === 'VEVENT' && event) {
        // Предыдущее событие не закрыто: оно оборвано.
        calendar.broken += 1;
        stack.splice(stack.lastIndexOf('VEVENT'));
      }
      stack.push(component);
      if (component === 'VEVENT') event = [];
      if (component === 'STANDARD' || component === 'DAYLIGHT') zonePart = { offsetMin: 0, month: 0, weekday: 0, nth: 0 };
      continue;
    }
    if (name === 'END') {
      const component = stack.pop();
      if (component === 'VEVENT' && event) {
        finish(event);
        event = null;
      }
      if ((component === 'STANDARD' || component === 'DAYLIGHT') && zonePart && zoneId) {
        calendar.zones.set(zoneId, [...(calendar.zones.get(zoneId) ?? []), zonePart]);
        zonePart = null;
      }
      continue;
    }
    const current = stack[stack.length - 1];
    // Свойства вложенных напоминаний (VALARM) к самому событию не относятся.
    if (current === 'VEVENT') event?.push(property);
    else if (current === 'VCALENDAR' && name === 'X-WR-CALNAME') calendar.name = unescapeText(value).trim();
    else if (current === 'VTIMEZONE' && name === 'TZID') zoneId = value.trim();
    else if (zonePart && name === 'TZOFFSETTO') zonePart.offsetMin = parseOffset(value);
    else if (zonePart && name === 'RRULE') {
      const rule = parseRule(value);
      const day = /^(-?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(rule.BYDAY ?? '');
      if (rule.BYMONTH && day) {
        zonePart.month = Number(rule.BYMONTH);
        zonePart.weekday = WEEKDAYS.indexOf(day[2]!);
        zonePart.nth = Number(day[1] ?? 1);
      }
    }
  }
  if (event) calendar.broken += 1;
  return calendar;
}

// ── Часовые пояса ─────────────────────────────────────────────────────

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatterFor(zone: string): Intl.DateTimeFormat | null {
  if (!formatters.has(zone)) {
    let formatter: Intl.DateTimeFormat | null = null;
    // «/mozilla.org/…/Europe/Moscow» → «Europe/Moscow».
    const iana = /(?:Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)\/[A-Za-z0-9_+\-/]+$/.exec(zone)?.[0] ?? zone;
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: iana, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
      if (typeof formatter.formatToParts !== 'function') formatter = null;
    } catch {
      formatter = null;
    }
    formatters.set(zone, formatter);
  }
  return formatters.get(zone)!;
}

function intlOffset(formatter: Intl.DateTimeFormat, instant: number): number {
  const parts: Record<string, number> = {};
  for (const p of formatter.formatToParts(new Date(instant))) parts[p.type] = Number(p.value);
  const shown = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour! % 24, parts.minute!, parts.second!);
  return shown - instant;
}

function transition(year: number, part: ZonePart): number {
  const first = new Date(Date.UTC(year, part.month - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(year, part.month, 0)).getUTCDate();
  let day = 1 + ((part.weekday - first + 7) % 7) + (Math.max(part.nth, 1) - 1) * 7;
  if (part.nth < 0) {
    while (day + 7 <= length) day += 7;
    day += (part.nth + 1) * 7;
  }
  return Date.UTC(year, part.month - 1, day, 2);
}

function definedOffset(parts: ZonePart[], wallUtc: number): number {
  const yearly = parts.filter((p) => p.month > 0);
  if (yearly.length < 2) return parts[parts.length - 1]!.offsetMin * 60_000;
  const year = new Date(wallUtc).getUTCFullYear();
  const passed = yearly
    .map((p) => ({ at: transition(year, p), offset: p.offsetMin }))
    .sort((a, b) => a.at - b.at);
  const active = [...passed].reverse().find((p) => p.at <= wallUtc) ?? passed[passed.length - 1]!;
  return active.offset * 60_000;
}

function toDate(wall: Wall, zones: IcsCalendar['zones']): Date {
  const { year, month, day, hour, minute, second, zone } = wall;
  const local = () => new Date(year, month - 1, day, hour, minute, second);
  if (wall.dateOnly || zone === 'local') return local();
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  if (zone === 'utc') return new Date(asUtc);
  const formatter = formatterFor(zone);
  if (formatter) {
    const guess = asUtc - intlOffset(formatter, asUtc);
    return new Date(asUtc - intlOffset(formatter, guess));
  }
  const defined = zones.get(zone);
  return defined?.length ? new Date(asUtc - definedOffset(defined, asUtc)) : local();
}

// ── Повторы ───────────────────────────────────────────────────────────

/** Все вычисления дат ведутся «по настенным часам» пояса события: переход на летнее время не сдвигает время. */
const dayNumber = (w: Wall) => Date.UTC(w.year, w.month - 1, w.day) / DAY;

function withDay(base: Wall, number: number): Wall {
  const d = new Date(number * DAY);
  return { ...base, year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

const list = (value: string | undefined) => (value ? value.split(',').map(Number).filter(Number.isFinite) : []);

function monthDays(year: number, month: number, rule: Record<string, string>, fallbackDay: number): number[] {
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const base = Date.UTC(year, month - 1, 1) / DAY;
  const weekdayOf = (day: number) => new Date((base + day - 1) * DAY).getUTCDay();
  const all = Array.from({ length }, (_, i) => i + 1);
  const byMonthDay = list(rule.BYMONTHDAY).map((d) => (d < 0 ? length + d + 1 : d));
  let days: number[];
  if (rule.BYDAY) {
    days = [];
    for (const item of rule.BYDAY.split(',')) {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(item);
      if (!m) continue;
      const matching = all.filter((d) => weekdayOf(d) === WEEKDAYS.indexOf(m[2]!));
      if (!m[1]) days.push(...matching);
      else {
        const nth = Number(m[1]);
        const found = matching[nth > 0 ? nth - 1 : matching.length + nth];
        if (found) days.push(found);
      }
    }
    if (byMonthDay.length) days = days.filter((d) => byMonthDay.includes(d));
  } else days = byMonthDay.length ? byMonthDay : [fallbackDay];
  days = [...new Set(days.filter((d) => d >= 1 && d <= length))].sort((a, b) => a - b);
  const positions = list(rule.BYSETPOS);
  if (positions.length) {
    days = positions
      .map((p) => days[p > 0 ? p - 1 : days.length + p])
      .filter((d): d is number => d !== undefined)
      .sort((a, b) => a - b);
  }
  return days.map((d) => base + d - 1);
}

/** Дни повторов в периоде с номером index (0 — период самого DTSTART). */
function periodDays(start: Wall, rule: Record<string, string>, index: number): number[] | null {
  const interval = Math.max(1, Number(rule.INTERVAL ?? 1) || 1);
  const step = index * interval;
  const months = list(rule.BYMONTH);
  const first = dayNumber(start);
  switch (rule.FREQ) {
    case 'DAILY': {
      const day = first + step;
      const d = new Date(day * DAY);
      const byDay = rule.BYDAY?.split(',');
      const monthDay = list(rule.BYMONTHDAY);
      const fits =
        (!byDay || byDay.includes(WEEKDAYS[d.getUTCDay()]!)) &&
        (!months.length || months.includes(d.getUTCMonth() + 1)) &&
        (!monthDay.length || monthDay.includes(d.getUTCDate()));
      return fits ? [day] : [];
    }
    case 'WEEKLY': {
      const weekStart = Math.max(0, WEEKDAYS.indexOf(rule.WKST ?? 'MO'));
      const shift = (n: number) => (n - weekStart + 7) % 7;
      const startOfWeek = first - shift(new Date(first * DAY).getUTCDay()) + step * 7;
      const wanted = rule.BYDAY
        ? rule.BYDAY.split(',').map((d) => WEEKDAYS.indexOf(d.slice(-2))).filter((n) => n >= 0)
        : [new Date(first * DAY).getUTCDay()];
      return wanted.map((n) => startOfWeek + shift(n)).sort((a, b) => a - b);
    }
    case 'MONTHLY': {
      const total = start.month - 1 + step;
      const year = start.year + Math.floor(total / 12);
      const month = (total % 12) + 1;
      return months.length && !months.includes(month) ? [] : monthDays(year, month, rule, start.day);
    }
    case 'YEARLY': {
      const year = start.year + step;
      return (months.length ? months : [start.month]).flatMap((m) => monthDays(year, m, rule, start.day));
    }
    default:
      return null;
  }
}

/** Начала повторов не позже `to`, включая исходное событие. */
function repeats(event: RawEvent, zones: IcsCalendar['zones'], from: Date, to: Date): Wall[] {
  const result: Wall[] = [event.start];
  const rule = event.rule;
  if (!rule) return result;
  const count = Number(rule.COUNT ?? 0) || Infinity;
  const untilWall = rule.UNTIL ? parseWall(rule.UNTIL, { TZID: event.start.zone }) : null;
  if (untilWall?.dateOnly) Object.assign(untilWall, { hour: 23, minute: 59, second: 59, dateOnly: false });
  const until = untilWall ? toDate(untilWall, zones).getTime() : Infinity;
  const first = dayNumber(event.start);
  const earliest = Math.floor(from.getTime() / DAY) - 2;
  let made = 1;

  for (let index = 0; index < MAX_ITERATIONS && made < count && result.length < MAX_PER_EVENT; index += 1) {
    const days = periodDays(event.start, rule, index);
    if (days === null) break;
    let beyond = false;
    for (const day of days) {
      if (day <= first || made >= count) continue;
      const wall = withDay(event.start, day);
      const time = toDate(wall, zones).getTime();
      if (time > until || time >= to.getTime()) {
        beyond = true;
        break;
      }
      made += 1;
      // Повторы задолго до окна только считаются (для COUNT), но не копятся.
      if (day >= earliest) result.push(wall);
    }
    if (beyond) break;
    // Правило, которое не даёт ни одной даты, всё равно должно когда-то закончиться.
    if (!days.length && index > 5000) break;
  }
  return result;
}

const wallId = (w: Wall) =>
  `${w.year}${String(w.month).padStart(2, '0')}${String(w.day).padStart(2, '0')}` +
  (w.dateOnly ? '' : `T${String(w.hour).padStart(2, '0')}${String(w.minute).padStart(2, '0')}`);

/** Все события и повторы, пересекающиеся с интервалом [from, to). */
export function expandCalendar(calendar: IcsCalendar, from: Date, to: Date): Occurrence[] {
  const { zones } = calendar;
  const overrides = new Map<string, Map<number, RawEvent>>();
  for (const event of calendar.events) {
    if (!event.recurrenceId) continue;
    const own = overrides.get(event.uid) ?? new Map<number, RawEvent>();
    own.set(toDate(event.recurrenceId, zones).getTime(), event);
    overrides.set(event.uid, own);
  }

  const result = new Map<string, Occurrence>();
  const add = (event: RawEvent, startWall: Wall, key: string) => {
    const start = toDate(startWall, zones);
    const baseStart = toDate(event.start, zones).getTime();
    let length = event.durationMs;
    if (event.end) length = toDate(event.end, zones).getTime() - baseStart;
    if (length === null) length = event.start.dateOnly ? DAY : 60 * 60_000;
    // Нулевая или отрицательная длительность заменяется часом.
    if (length <= 0) length = 60 * 60_000;
    const end = new Date(start.getTime() + length);
    if (start >= to || end <= from) return;
    result.set(key, {
      key,
      summary: event.summary,
      description: event.description,
      start,
      end,
      allDay: event.start.dateOnly || length >= 20 * 60 * 60_000,
      cancelled: event.cancelled,
      ...(event.tentative ? { tentative: true } : {}),
      ...(event.attendee ? { attendee: event.attendee } : {}),
    });
  };

  const used = new Set<RawEvent>();
  for (const event of calendar.events) {
    if (event.recurrenceId) continue;
    const recurring = Boolean(event.rule) || event.extra.length > 0;
    if (!recurring) {
      add(event, event.start, event.uid);
      continue;
    }
    const excluded = new Set(event.excluded.map((w) => toDate(w, zones).getTime()));
    const excludedDays = new Set(event.excluded.filter((w) => w.dateOnly).map(dayNumber));
    const own = overrides.get(event.uid);
    for (const wall of [...repeats(event, zones, from, to), ...event.extra]) {
      const time = toDate(wall, zones).getTime();
      const key = `${event.uid}|${wallId(wall)}`;
      const changed = own?.get(time);
      if (changed) {
        used.add(changed);
        add(changed, changed.start, key);
      } else if (!excluded.has(time) && !excludedDays.has(dayNumber(wall))) {
        add(event, wall, key);
      }
    }
  }
  // Перенесённые повторы, чьё исходное время вне окна или вне правила.
  for (const event of calendar.events) {
    if (event.recurrenceId && !used.has(event)) add(event, event.start, `${event.uid}|${wallId(event.recurrenceId)}`);
  }
  return [...result.values()].sort((a, b) => a.start.getTime() - b.start.getTime());
}

const pad2 = (n: number): string => String(n).padStart(2, '0');
const esc = (v: string | undefined | null): string =>
  String(v ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
const fmtDate = (d: Date): string => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
const fmtLocal = (d: Date): string =>
  `${fmtDate(d)}T${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
const fmtUtc = (d: Date): string =>
  `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;

export interface AppointmentIcsInput {
  uid: string;
  summary: string;
  description?: string;
  start: Date;
  end: Date;
  allDay?: boolean;
}

export function buildAppointmentIcs(input: AppointmentIcsInput): string {
  const startLine = input.allDay
    ? `DTSTART;VALUE=DATE:${fmtDate(input.start)}`
    : `DTSTART:${fmtLocal(input.start)}`;
  const endSafe = input.end.getTime() > input.start.getTime() ? input.end : new Date(input.start.getTime() + 3600000);
  const endLine = input.allDay
    ? `DTEND;VALUE=DATE:${fmtDate(new Date(endSafe.getTime() + 86400000))}`
    : `DTEND:${fmtLocal(endSafe)}`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AK Studio//Appointment//RU',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${esc(input.uid || 'ak-studio-event')}@ak-studio`,
    `DTSTAMP:${fmtUtc(new Date())}`,
    startLine,
    endLine,
    `SUMMARY:${esc(input.summary || '\u0417\u0430\u043f\u0438\u0441\u044c')}`,
  ];
  if (input.description && input.description.trim()) {
    lines.push(`DESCRIPTION:${esc(input.description.trim())}`);
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
