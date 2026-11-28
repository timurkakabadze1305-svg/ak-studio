/** Синтез классического двухсложного сигнала в стиле ICQ через Web Audio API. */
import type { AppServices } from './app';

let audioCtx: AudioContext | null = null;
let unlocked = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  return audioCtx;
}

export function unlockIcqAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  if (!unlocked) {
    try {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
      unlocked = true;
    } catch {}
  }
}

export function installIcqGestureUnlock(): () => void {
  if (typeof document === 'undefined') return () => {};
  const handler = () => unlockIcqAudio();
  document.addEventListener('pointerdown', handler, { passive: true });
  document.addEventListener('touchstart', handler, { passive: true });
  document.addEventListener('click', handler, { passive: true });
  return () => {
    document.removeEventListener('pointerdown', handler);
    document.removeEventListener('touchstart', handler);
    document.removeEventListener('click', handler);
  };
}

/** Классический двухсложный "а-оу!" в стиле ICQ. */
export function playIcqSound(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;

    // Общий вокальный ограничитель верха, чтобы не было высокого "песка"
    const masterGain = ctx.createGain();
    const airCut = ctx.createBiquadFilter();
    airCut.type = 'lowpass';
    airCut.frequency.setValueAtTime(2500, now);
    airCut.Q.setValueAtTime(1.1, now);
    masterGain.gain.setValueAtTime(0.95, now);
    airCut.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Слог 1 ("А-"): короткий плотный старт с подъёмом 560 -> 760 Гц
    const osc1 = ctx.createOscillator();
    const f1_low = ctx.createBiquadFilter();
    const f1_high = ctx.createBiquadFilter();
    const g1 = ctx.createGain();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(560, now);
    osc1.frequency.exponentialRampToValueAtTime(760, now + 0.085);
    f1_low.type = 'bandpass';
    f1_low.frequency.setValueAtTime(860, now);
    f1_low.frequency.exponentialRampToValueAtTime(1120, now + 0.085);
    f1_low.Q.setValueAtTime(3.2, now);
    f1_high.type = 'bandpass';
    f1_high.frequency.setValueAtTime(1450, now);
    f1_high.frequency.exponentialRampToValueAtTime(1820, now + 0.085);
    f1_high.Q.setValueAtTime(2.6, now);
    g1.gain.setValueAtTime(0.001, now);
    g1.gain.linearRampToValueAtTime(0.45, now + 0.012);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc1.connect(f1_low);
    osc1.connect(f1_high);
    f1_low.connect(g1);
    f1_high.connect(g1);
    g1.connect(airCut);
    osc1.start(now);
    osc1.stop(now + 0.1);

    // Слог 2 ("-оу!"): быстрый захват и чёткий спад 790 -> 370 Гц с округлым "-оу"
    const t2 = now + 0.088;
    const osc2 = ctx.createOscillator();
    const sub2 = ctx.createOscillator();
    const f2_low = ctx.createBiquadFilter();
    const f2_high = ctx.createBiquadFilter();
    const g2 = ctx.createGain();
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(720, t2);
    osc2.frequency.linearRampToValueAtTime(810, t2 + 0.028);
    osc2.frequency.exponentialRampToValueAtTime(370, t2 + 0.21);
    sub2.type = 'triangle';
    sub2.frequency.setValueAtTime(360, t2);
    sub2.frequency.exponentialRampToValueAtTime(185, t2 + 0.21);
    f2_low.type = 'bandpass';
    f2_low.frequency.setValueAtTime(980, t2);
    f2_low.frequency.exponentialRampToValueAtTime(480, t2 + 0.21);
    f2_low.Q.setValueAtTime(3.6, t2);
    f2_high.type = 'bandpass';
    f2_high.frequency.setValueAtTime(1650, t2);
    f2_high.frequency.exponentialRampToValueAtTime(760, t2 + 0.21);
    f2_high.Q.setValueAtTime(2.5, t2);
    g2.gain.setValueAtTime(0.001, t2);
    g2.gain.linearRampToValueAtTime(0.52, t2 + 0.015);
    g2.gain.exponentialRampToValueAtTime(0.001, t2 + 0.23);
    osc2.connect(f2_low);
    osc2.connect(f2_high);
    sub2.connect(f2_low);
    f2_low.connect(g2);
    f2_high.connect(g2);
    g2.connect(airCut);
    osc2.start(t2);
    sub2.start(t2);
    osc2.stop(t2 + 0.24);
    sub2.stop(t2 + 0.24);
  } catch {}
}
const NOTIFIED_KEY = 'ak_studio_icq_notified_v1';

export interface DueReminderAlert {
  id: string;
  kind: 'client' | 'master';
  eventKey: string;
  title: string;
  subtitle: string;
  offsetMin: number;
  triggeredAt: number;
}

type ReminderListener = (alerts: DueReminderAlert[]) => void;

let pendingAlerts: DueReminderAlert[] = [];
const listeners = new Set<ReminderListener>();

function emitAlerts(): void {
  const snapshot = pendingAlerts.slice();
  for (const fn of listeners) {
    try { fn(snapshot); } catch {}
  }
}

export function subscribeDueReminders(fn: ReminderListener): () => void {
  listeners.add(fn);
  try { fn(pendingAlerts.slice()); } catch {}
  return () => { listeners.delete(fn); };
}

export function dismissDueReminder(id: string): void {
  pendingAlerts = pendingAlerts.filter((a) => a.id !== id);
  emitAlerts();
}

export function clearDueReminders(): void {
  pendingAlerts = [];
  emitAlerts();
}

function loadNotifiedSet(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set();
    const raw = localStorage.getItem(NOTIFIED_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.slice(-400)) : new Set();
  } catch {
    return new Set();
  }
}

function saveNotifiedSet(set: Set<string>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(Array.from(set).slice(-400)));
  } catch {}
}

function ruleToMinutes(rule: unknown): number {
  if (!rule || typeof rule !== 'object') return 0;
  const rec = rule as Record<string, unknown>;
  if (typeof rec.offsetMin === 'number') return rec.offsetMin;
  if (typeof rec.minutes === 'number') return rec.minutes;
  const amt = Math.max(0, Number(rec.amount) || 0);
  if (rec.unit === 'day') return amt * 1440;
  if (rec.unit === 'hour') return amt * 60;
  return amt;
}

function formatTimeHm(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return hh + ':' + mm;
}

export async function checkDueRemindersAndRing(services: AppServices): Promise<boolean> {
  try {
    const settings = await services.store.getSettings();
    const now = services.now();
    const nowMs = now.getTime();
    const items = await services.agenda.list(new Date(nowMs - 5 * 60_000), new Date(nowMs + 7 * 86_400_000));
    const notified = loadNotifiedSet();
    const newlyAdded: DueReminderAlert[] = [];
    let triggered = false;

    const enabledRules = Array.isArray(settings.reminderRules)
      ? settings.reminderRules.filter((r) => Boolean((r as { enabled?: boolean }).enabled))
      : [];

    const clientOffsets = enabledRules
      .filter((r) => {
        const rec = r as unknown as Record<string, unknown>;
        return rec.kind === 'client' || rec.target === 'client' || rec.channel === 'client';
      })
      .map(ruleToMinutes)
      .filter((m) => m > 0);

    const masterOffsets = enabledRules
      .filter((r) => {
        const rec = r as unknown as Record<string, unknown>;
        return rec.kind === 'master' || rec.target === 'master' || !rec.kind;
      })
      .map(ruleToMinutes)
      .filter((m) => m > 0);

    const effectiveMasterOffsets =
      itemOffsetsOrDefault(masterOffsets, [60]);
    const effectiveClientOffsets =
      clientOffsets.length > 0 ? clientOffsets : [1440];

    for (const item of items) {
      const startMs = item.event.start.getTime();
      const timeStr = formatTimeHm(item.event.start);
      const clientName = item.client?.name || item.event.title || 'лиент';
      const serviceName = item.service?.name ? ' · ' + item.service.name : '';

      // 1) апоминание мастеру о скорой записи
      const customOffsets =
        item.appointment?.reminderOffsetsMin && item.appointment.reminderOffsetsMin.length
          ? item.appointment.reminderOffsetsMin.filter((m) => m > 0)
          : effectiveMasterOffsets;

      for (const offsetMin of customOffsets) {
        const triggerMs = startMs - offsetMin * 60_000;
        const diffMs = nowMs - triggerMs;
        if (diffMs >= 0 && diffMs <= 120_000) {
          const tag = 'master:' + item.event.key + ':' + String(offsetMin) + ':' + String(triggerMs);
          if (!notified.has(tag)) {
            notified.add(tag);
            triggered = true;
            newlyAdded.push({
              id: tag,
              kind: 'master',
              eventKey: item.event.key,
              title: 'Скоро запись: ' + timeStr + ' — ' + clientName,
              subtitle: 'ерез ' + String(offsetMin) + ' мин' + serviceName,
              offsetMin,
              triggeredAt: nowMs,
            });
          }
        }
      }

      // 2) апоминание клиенту (если ещё не отправлено)
      const alreadySent = Boolean(item.appointment?.reminderSentAt);
      if (!alreadySent) {
        for (const offsetMin of effectiveClientOffsets) {
          const triggerMs = startMs - offsetMin * 60_000;
          const diffMs = nowMs - triggerMs;
          if (diffMs >= 0 && diffMs <= 120_000) {
            const tag = 'client:' + item.event.key + ':' + String(offsetMin) + ':' + String(triggerMs);
            if (!notified.has(tag)) {
              notified.add(tag);
              triggered = true;
              newlyAdded.push({
                id: tag,
                kind: 'client',
                eventKey: item.event.key,
                title: 'апомнить клиенту: ' + clientName,
                subtitle: 'апись в ' + timeStr + serviceName,
                offsetMin,
                triggeredAt: nowMs,
              });
            }
          }
        }
      }
    }

    if (triggered) {
      saveNotifiedSet(notified);
      playIcqSound();
      if (newlyAdded.length > 0) {
        const existingIds = new Set(pendingAlerts.map((a) => a.id));
        const uniqueNew = newlyAdded.filter((a) => !existingIds.has(a.id));
        if (uniqueNew.length > 0) {
          pendingAlerts = [...uniqueNew, ...pendingAlerts].slice(0, 8);
          emitAlerts();
        }
      }
    }
    return triggered;
  } catch {
    return false;
  }
}

function itemOffsetsOrDefault(list: number[], fallback: number[]): number[] {
  return list.length > 0 ? list : fallback;
}
