import { DEFAULT_SETTINGS } from '../../src/domain/defaults';
import {
  applyQuietHours, findDueReminders, isQuietTime, planReminders, REFILL_ID, rulesFromOffsets,
  type PlanInput, type ReminderSubject,
} from '../../src/domain/reminders';

const quiet = DEFAULT_SETTINGS.quietHours; // 22:00–08:00
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute);

const subject = (patch: Partial<ReminderSubject> = {}): ReminderSubject => ({
  eventKey: 'e1',
  start: at(28, 14, 0),
  allDay: false,
  label: 'Анна — Маникюр',
  linked: true,
  sent: false,
  ...patch,
});

const plan = (patch: Partial<PlanInput> = {}) =>
  planReminders({
    now: at(26, 12),
    subjects: [subject()],
    rules: DEFAULT_SETTINGS.reminderRules,
    quietHours: quiet,
    horizonDays: 60,
    limit: 400,
    ...patch,
  });

describe('тихие часы', () => {
  it('интервал через полночь', () => {
    expect(isQuietTime(at(27, 22, 0), quiet)).toBe(true);
    expect(isQuietTime(at(27, 7, 59), quiet)).toBe(true);
    expect(isQuietTime(at(27, 8, 0), quiet)).toBe(false);
    expect(isQuietTime(at(27, 21, 59), quiet)).toBe(false);
  });

  it('интервал внутри дня и выключенные тихие часы', () => {
    expect(isQuietTime(at(27, 13, 30), { enabled: true, from: '13:00', to: '14:00' })).toBe(true);
    expect(isQuietTime(at(27, 23), { ...quiet, enabled: false })).toBe(false);
    expect(isQuietTime(at(27, 23), { enabled: true, from: '10:00', to: '10:00' })).toBe(false);
  });

  it('ночное уведомление откладывается на утро', () => {
    expect(applyQuietHours(at(27, 23, 30), at(28, 23, 30), quiet)).toEqual(at(28, 8));
    expect(applyQuietHours(at(27, 6, 0), at(28, 6, 0), quiet)).toEqual(at(27, 8));
  });

  it('если утро позже визита — приходит перед тихими часами', () => {
    expect(applyQuietHours(at(28, 6, 0), at(28, 7, 0), quiet)).toEqual(at(27, 21, 59));
    expect(applyQuietHours(at(28, 7, 0), at(28, 8, 0), quiet)).toEqual(at(27, 21, 59));
  });
});

describe('план напоминаний', () => {
  it('за сутки — предложение клиенту, за час — мастеру', () => {
    const { notifications, truncated } = plan();
    expect(truncated).toBe(false);
    expect(notifications.map((n) => [n.fireAt, n.data.kind, n.title])).toEqual([
      [at(27, 14), 'client', 'Отправить напоминание клиенту?'],
      [at(28, 13), 'master', 'Напоминание о записи'],
    ]);
    expect(notifications[0]!.body).toBe('Анна — Маникюр: завтра в 14:00');
    expect(notifications[1]!.body).toBe('Анна — Маникюр: сегодня в 14:00');
  });

  it('прошедшие напоминания не планируются', () => {
    expect(plan({ now: at(27, 15) }).notifications.map((n) => n.data.kind)).toEqual(['master']);
  });

  it('напоминание, отложенное тихими часами в будущее, сохраняется', () => {
    const result = plan({ now: at(28, 7), subjects: [subject({ start: at(28, 23) })] });
    expect(result.notifications.map((n) => n.fireAt)).toEqual([at(28, 8), at(28, 21, 59)]);
  });

  it('отправленное напоминание клиенту больше не предлагается', () => {
    expect(plan({ subjects: [subject({ sent: true })] }).notifications.map((n) => n.data.kind)).toEqual(['master']);
  });

  it('событие без клиента напоминает только мастеру', () => {
    expect(plan({ subjects: [subject({ linked: false })] }).notifications.map((n) => n.data.kind)).toEqual([
      'master',
      'master',
    ]);
  });

  it('горизонт 60 дней, события «весь день» и выключенные правила пропускаются', () => {
    const far = subject({ eventKey: 'far', start: new Date(2027, 1, 10, 12) });
    const inside = subject({ eventKey: 'in', start: new Date(2027, 0, 20, 12) });
    const allDay = subject({ eventKey: 'day', allDay: true });
    const result = plan({ subjects: [far, inside, allDay] });
    expect(new Set(result.notifications.map((n) => n.data.eventKey))).toEqual(new Set(['in']));
    expect(plan({ rules: [{ id: 'x', offsetMin: 60, kind: 'master', enabled: false }] }).notifications).toEqual([]);
  });

  it('перенос меняет подпись, но не идентификатор', () => {
    const before = plan().notifications[0]!;
    const after = plan({ subjects: [subject({ start: at(28, 15) })] }).notifications[0]!;
    expect(after.id).toBe(before.id);
    expect(after.signature).not.toBe(before.signature);
  });

  it('лимит iOS: ближайшие и напоминание открыть приложение', () => {
    const subjects = Array.from({ length: 50 }, (_, i) =>
      subject({ eventKey: `e${i}`, start: new Date(2026, 10, 29 + i, 14) }),
    );
    const { notifications, truncated } = plan({ subjects, limit: 60 });
    expect(truncated).toBe(true);
    expect(notifications).toHaveLength(60);
    const refill = notifications[59]!;
    expect(refill.id).toBe(REFILL_ID);
    expect(refill.fireAt).toEqual(notifications[58]!.fireAt);
    const times = notifications.map((n) => n.fireAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('несколько индивидуальных напоминаний на запись (за 2 суток, за сутки, за 3 часа)', () => {
    const custom = rulesFromOffsets([48 * 60, 24 * 60, 3 * 60]);
    const { notifications } = plan({
      now: at(25, 10),
      subjects: [subject({ start: at(28, 14), rules: custom })],
    });
    expect(notifications.map((n) => n.fireAt)).toEqual([at(26, 14), at(27, 14), at(28, 11)]);
    expect(notifications.every((n) => n.data.kind === 'client')).toBe(true);
  });

  it('findDueReminders находит наступившие, но ещё не отправленные напоминания', () => {
    const due = findDueReminders({
      now: at(27, 15),
      subjects: [
        subject({ eventKey: 'due1', start: at(28, 14), sent: false }),
        subject({ eventKey: 'sent1', start: at(28, 15), sent: true }),
        subject({ eventKey: 'future1', start: at(29, 18), sent: false }),
        subject({ eventKey: 'past1', start: at(27, 10), sent: false }),
      ],
      rules: DEFAULT_SETTINGS.reminderRules,
      quietHours: quiet,
    });
    expect(due.map((d) => d.eventKey)).toEqual(['due1']);
  });
});
