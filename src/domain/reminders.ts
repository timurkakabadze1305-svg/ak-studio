/** План локальных уведомлений: смещения, тихие часы, горизонт 60 дней, лимит системы. */
import { addDays, addMinutes, atMinutes, formatTime, parseTime, relativeDay } from './dates';
import { hashString } from './id';
import type { QuietHours, ReminderKind, ReminderRule } from './types';

export const NOTIFICATION_PREFIX = 'zapis:';
export const REFILL_ID = `${NOTIFICATION_PREFIX}refill`;

export interface ReminderSubject {
  eventKey: string;
  start: Date;
  allDay: boolean;
  /** «Анна — Маникюр» */
  label: string;
  /** Есть ли привязанный клиент: без него напоминать клиенту некому. */
  linked: boolean;
  /** Напоминание клиенту уже отмечено отправленным. */
  sent: boolean;
  /** Индивидуальные правила напоминаний для этой записи (если заданы). */
  rules?: ReminderRule[];
}

export interface DueReminder {
  eventKey: string;
  label: string;
  start: Date;
  fireAt: Date;
}

export function rulesFromOffsets(offsetsMin: number[]): ReminderRule[] {
  const unique = [...new Set(offsetsMin.filter((m) => Number.isInteger(m) && m > 0))].sort((a, b) => b - a);
  return unique.map((offsetMin) => ({
    id: `custom_${offsetMin}`,
    offsetMin,
    kind: 'client',
    enabled: true,
  }));
}

export interface PlannedNotification {
  id: string;
  fireAt: Date;
  title: string;
  body: string;
  data: { kind: ReminderKind | 'refill'; eventKey: string };
  /** Меняется вместе с содержимым или временем — тогда уведомление перепланируется. */
  signature: string;
}

export interface ReminderPlan {
  notifications: PlannedNotification[];
  /** Не все напоминания поместились в системный лимит. */
  truncated: boolean;
}

function quietBounds(quiet: QuietHours): { from: number; to: number } | null {
  if (!quiet.enabled) return null;
  const from = parseTime(quiet.from);
  const to = parseTime(quiet.to);
  if (from === null || to === null || from === to) return null;
  return { from, to };
}

export function isQuietTime(date: Date, quiet: QuietHours): boolean {
  const bounds = quietBounds(quiet);
  if (!bounds) return false;
  const minute = date.getHours() * 60 + date.getMinutes();
  const { from, to } = bounds;
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/**
 * Сдвигает уведомление из тихих часов на их окончание. Если окончание тихих часов наступает
 * не раньше начала визита, напоминание было бы бесполезным — тогда оно приходит
 * за минуту до начала тихих часов.
 */
export function applyQuietHours(raw: Date, eventStart: Date, quiet: QuietHours): Date {
  const bounds = quietBounds(quiet);
  if (!bounds || !isQuietTime(raw, quiet)) return raw;
  let end = atMinutes(raw, bounds.to);
  if (end.getTime() <= raw.getTime()) end = atMinutes(addDays(raw, 1), bounds.to);
  if (end.getTime() < eventStart.getTime()) return end;
  let begin = atMinutes(raw, bounds.from);
  if (begin.getTime() > raw.getTime()) begin = atMinutes(addDays(raw, -1), bounds.from);
  return addMinutes(begin, -1);
}

function sign(fireAt: Date, title: string, body: string, key: string): string {
  return hashString(`${fireAt.getTime()}|${title}|${body}|${key}`);
}

export interface PlanInput {
  now: Date;
  subjects: ReminderSubject[];
  rules: ReminderRule[];
  quietHours: QuietHours;
  horizonDays: number;
  /** Максимум отложенных уведомлений на платформе. */
  limit: number;
}

export function planReminders(input: PlanInput): ReminderPlan {
  const { now, subjects, rules, quietHours, horizonDays, limit } = input;
  const horizon = addDays(now, horizonDays);
  const planned = new Map<string, PlannedNotification>();
  const taken = new Set<string>();
  // Правила «клиенту» идут первыми: при совпадении времени остаётся более полезное уведомление.
  const sortRules = (list: ReminderRule[]) =>
    [...list].sort((a, b) => Number(b.kind === 'client') - Number(a.kind === 'client'));
  const defaultOrdered = sortRules(rules);

  for (const subject of subjects) {
    if (subject.allDay) continue;
    if (subject.start.getTime() <= now.getTime() || subject.start.getTime() > horizon.getTime()) continue;
    const ordered = subject.rules && subject.rules.length > 0 ? sortRules(subject.rules) : defaultOrdered;
    for (const rule of ordered) {
      if (!rule.enabled || rule.offsetMin < 0) continue;
      const kind: ReminderKind = rule.kind === 'client' && subject.linked ? 'client' : 'master';
      if (kind === 'client' && subject.sent) continue;
      const fireAt = applyQuietHours(addMinutes(subject.start, -rule.offsetMin), subject.start, quietHours);
      if (fireAt.getTime() <= now.getTime()) continue;
      const slot = `${subject.eventKey}|${fireAt.getTime()}`;
      if (taken.has(slot)) continue;
      taken.add(slot);
      const when = `${relativeDay(subject.start, fireAt)} в ${formatTime(subject.start)}`;
      const title = kind === 'client' ? 'Отправить напоминание клиенту?' : 'Напоминание о записи';
      const body = `${subject.label}: ${when}`;
      const id = `${NOTIFICATION_PREFIX}${subject.eventKey}:${rule.id}`;
      planned.set(id, {
        id,
        fireAt,
        title,
        body,
        data: { kind, eventKey: subject.eventKey },
        signature: sign(fireAt, title, body, `${kind}:${subject.eventKey}`),
      });
    }
  }

  const sorted = [...planned.values()].sort(
    (a, b) => a.fireAt.getTime() - b.fireAt.getTime() || a.id.localeCompare(b.id),
  );
  if (sorted.length <= limit) return { notifications: sorted, truncated: false };

  const kept = sorted.slice(0, Math.max(0, limit - 1));
  const refillAt = kept.length ? kept[kept.length - 1]!.fireAt : sorted[0]!.fireAt;
  const title = 'Откройте «AK Studio»';
  const body = 'Так будут запланированы следующие напоминания.';
  kept.push({
    id: REFILL_ID,
    fireAt: refillAt,
    title,
    body,
    data: { kind: 'refill', eventKey: '' },
    signature: sign(refillAt, title, body, 'refill'),
  });
  return { notifications: kept, truncated: true };
}

/** Предстоящие записи, по которым уже пора отправить напоминание клиенту (для in-app подсказок в PWA). */
export function findDueReminders(input: {
  now: Date;
  subjects: ReminderSubject[];
  rules: ReminderRule[];
  quietHours: QuietHours;
}): DueReminder[] {
  const { now, subjects, rules, quietHours } = input;
  const due: DueReminder[] = [];
  for (const subject of subjects) {
    if (subject.allDay || !subject.linked || subject.sent) continue;
    if (subject.start.getTime() <= now.getTime()) continue;
    const active = (subject.rules && subject.rules.length > 0 ? subject.rules : rules).filter(
      (r) => r.enabled && r.kind === 'client' && r.offsetMin >= 0,
    );
    let latestDue: Date | null = null;
    for (const rule of active) {
      const fireAt = applyQuietHours(addMinutes(subject.start, -rule.offsetMin), subject.start, quietHours);
      if (fireAt.getTime() <= now.getTime()) {
        if (!latestDue || fireAt.getTime() > latestDue.getTime()) latestDue = fireAt;
      }
    }
    if (latestDue) {
      due.push({ eventKey: subject.eventKey, label: subject.label, start: subject.start, fireAt: latestDue });
    }
  }
  return due.sort((a, b) => a.start.getTime() - b.start.getTime());
}
