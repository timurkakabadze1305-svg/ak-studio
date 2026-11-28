/** Синтез сигнала в стиле ICQ через Web Audio API и проверка напоминаний каждые 15 сек. */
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

/** Характерный двухсложный сигнал "о-оу!" в стиле ICQ. */
export function playIcqSound(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;

    // Слог 1 ("О-"): мягкий подъём тона с формантным фильтром
    const osc1 = ctx.createOscillator();
    const harm1 = ctx.createOscillator();
    const filter1 = ctx.createBiquadFilter();
    const gain1 = ctx.createGain();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(490, now);
    osc1.frequency.exponentialRampToValueAtTime(670, now + 0.12);
    harm1.type = 'sine';
    harm1.frequency.setValueAtTime(980, now);
    harm1.frequency.exponentialRampToValueAtTime(1340, now + 0.12);
    filter1.type = 'bandpass';
    filter1.frequency.setValueAtTime(1150, now);
    filter1.frequency.exponentialRampToValueAtTime(1550, now + 0.12);
    filter1.Q.setValueAtTime(2.6, now);
    gain1.gain.setValueAtTime(0.001, now);
    gain1.gain.linearRampToValueAtTime(0.24, now + 0.025);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.145);
    osc1.connect(filter1);
    harm1.connect(filter1);
    filter1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    harm1.start(now);
    osc1.stop(now + 0.15);
    harm1.stop(now + 0.15);

    // Слог 2 ("-оу!"): характерный нисходящий изгиб
    const t2 = now + 0.145;
    const osc2 = ctx.createOscillator();
    const harm2 = ctx.createOscillator();
    const filter2 = ctx.createBiquadFilter();
    const gain2 = ctx.createGain();
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(710, t2);
    osc2.frequency.exponentialRampToValueAtTime(385, t2 + 0.24);
    harm2.type = 'sine';
    harm2.frequency.setValueAtTime(1420, t2);
    harm2.frequency.exponentialRampToValueAtTime(770, t2 + 0.24);
    filter2.type = 'bandpass';
    filter2.frequency.setValueAtTime(1600, t2);
    filter2.frequency.exponentialRampToValueAtTime(720, t2 + 0.24);
    filter2.Q.setValueAtTime(2.8, t2);
    gain2.gain.setValueAtTime(0.001, t2);
    gain2.gain.linearRampToValueAtTime(0.28, t2 + 0.025);
    gain2.gain.exponentialRampToValueAtTime(0.001, t2 + 0.27);
    osc2.connect(filter2);
    harm2.connect(filter2);
    filter2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(t2);
    harm2.start(t2);
    osc2.stop(t2 + 0.28);
    harm2.stop(t2 + 0.28);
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
