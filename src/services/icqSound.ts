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

function loadNotifiedSet(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set();
    const raw = localStorage.getItem(NOTIFIED_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.slice(-300)) : new Set();
  } catch {
    return new Set();
  }
}

function saveNotifiedSet(set: Set<string>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(Array.from(set).slice(-300)));
  } catch {}
}

export async function checkDueRemindersAndRing(services: AppServices): Promise<boolean> {
  try {
    const settings = await services.store.getSettings();
    const now = services.now();
    const nowMs = now.getTime();
    const items = await services.agenda.list(new Date(nowMs - 2 * 60_000), new Date(nowMs + 7 * 86_400_000));
    const notified = loadNotifiedSet();
    let triggered = false;
    for (const item of items) {
      const offsets = item.appointment?.reminderOffsetsMin && item.appointment.reminderOffsetsMin.length
        ? item.appointment.reminderOffsetsMin
        : settings.reminderRules.filter((r) => r.enabled).map((r) => {
            const rec = r as unknown as Record<string, unknown>;
            if (typeof rec.offsetMin === 'number') return rec.offsetMin;
            if (typeof rec.minutes === 'number') return rec.minutes;
            const amt = Math.max(0, Number(rec.amount) || 0);
            if (rec.unit === 'day') return amt * 1440;
            if (rec.unit === 'hour') return amt * 60;
            return amt;
          });
      for (const offsetMin of offsets) {
        if (!offsetMin || offsetMin <= 0) continue;
        const triggerMs = item.event.start.getTime() - offsetMin * 60_000;
        const diffMs = nowMs - triggerMs;
        if (diffMs >= 0 && diffMs <= 90_000) {
          const tag = item.event.id + ':' + String(offsetMin) + ':' + String(triggerMs);
          if (!notified.has(tag)) {
            notified.add(tag);
            triggered = true;
          }
        }
      }
    }
    if (triggered) {
      saveNotifiedSet(notified);
      playIcqSound();
    }
    return triggered;
  } catch {
    return false;
  }
}
