import { formatDateWithWeekday, formatDuration, parseTime, startOfWeek } from '../../src/domain/dates';
import { eventKey, parseEventKey } from '../../src/domain/events';
import { formatMetadata } from '../../src/domain/metadata';
import { reconcile } from '../../src/domain/reconcile';
import { buildSlots, findConflicts } from '../../src/domain/slots';
import type { Appointment, CalendarEvent } from '../../src/domain/types';

const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute);
const tag = (uid: string, serviceId = 's1', clientId = 'c1') => formatMetadata({ uid, serviceId, clientId });

const event = (id: string, patch: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id,
  calendarId: 'cal',
  title: `Событие ${id}`,
  notes: '',
  start: at(28, 10),
  end: at(28, 11),
  allDay: false,
  recurring: false,
  cancelled: false,
  ...patch,
});

const row = (uid: string, eventId: string, patch: Partial<Appointment> = {}): Appointment => ({
  uid, eventId, occurrence: '', calendarId: 'cal', clientId: 'c1', serviceId: 's1', status: 'scheduled', ...patch,
});

const run = (appointments: Appointment[], events: CalendarEvent[]) => {
  let n = 0;
  return reconcile({
    appointments,
    events,
    clientIds: new Set(['c1', 'c2']),
    serviceIds: new Set(['s1', 's2']),
    newId: () => `new${(n += 1)}`,
  });
};

describe('даты', () => {
  it('разбирает время', () => {
    expect(parseTime('14:30')).toBe(870);
    expect(parseTime('9.05')).toBe(545);
    expect(parseTime('0930')).toBe(570);
    expect(parseTime('9')).toBe(540);
    expect(parseTime('24:00')).toBeNull();
    expect(parseTime('12:60')).toBeNull();
    expect(parseTime('полдень')).toBeNull();
  });

  it('форматирует', () => {
    expect(formatDateWithWeekday(at(28, 10))).toBe('сб, 28 ноября');
    expect(formatDuration(90)).toBe('1 ч 30 мин');
    expect(formatDuration(2880)).toBe('2 дня');
    expect(startOfWeek(at(29, 10))).toEqual(new Date(2026, 10, 23));
  });
});

describe('слоты', () => {
  const input = {
    day: at(28, 0),
    durationMin: 60,
    stepMin: 30,
    workStart: '09:00',
    workEnd: '12:00',
    events: [event('1')],
    now: at(28, 9, 15),
  };

  it('отмечает занятые с учётом длительности и прошедшие', () => {
    const slots = buildSlots(input).map((s) => [s.start.getHours() * 60 + s.start.getMinutes(), s.busy, s.past]);
    expect(slots).toEqual([
      [540, false, true],
      [570, true, false],
      [600, true, false],
      [630, true, false],
      [660, false, false],
      [690, false, false],
    ]);
  });

  it('не считает занятостью изменяемую запись, отменённые и «весь день»', () => {
    const events = [event('1'), event('2', { cancelled: true }), event('3', { allDay: true })];
    expect(findConflicts(at(28, 10), at(28, 11), events, '1')).toEqual([]);
    expect(findConflicts(at(28, 11), at(28, 12), [event('1')])).toEqual([]);
  });
});

describe('сверка с календарём', () => {
  it('перенос не меняет запись, исчезнувшее событие попадает в missing', () => {
    const result = run([row('a', '1'), row('b', '2')], [event('1', { start: at(30, 16), end: at(30, 17) })]);
    expect(result.updates).toEqual([]);
    expect(result.links.get('1')?.uid).toBe('a');
    expect(result.missing.map((a) => a.uid)).toEqual(['b']);
  });

  it('восстанавливает связь по метке после смены ID события', () => {
    const result = run([row('a', 'old')], [event('new-id', { notes: tag('a') })]);
    expect(result.updates).toEqual([row('a', 'new-id')]);
    expect(result.creates).toEqual([]);
    expect(result.missing).toEqual([]);
  });

  it('применяет смену услуги из метки и оживляет отменённую запись', () => {
    const result = run([row('a', '1', { status: 'cancelled' })], [event('1', { notes: tag('a', 's2') })]);
    expect(result.updates).toEqual([row('a', '1', { serviceId: 's2' })]);
  });

  it('копия события получает собственную запись и не отбирает чужую', () => {
    const events = [event('1', { notes: tag('a') }), event('2', { notes: tag('a'), start: at(29, 10) })];
    const first = run([row('a', '1')], events);
    expect(first.creates).toEqual([row('new1', '2')]);
    const second = run([row('a', '1'), row('new1', '2')], events);
    expect(second.creates).toEqual([]);
    expect(second.updates).toEqual([]);
    // Проверка одной копии (как при открытии карточки) связывает её со своей записью.
    expect(run([row('a', '1'), row('new1', '2')], [events[1]!]).links.get('2')?.uid).toBe('new1');
  });

  it('создаёт запись по метке только для известного клиента', () => {
    const result = run([], [event('1', { notes: tag('x') }), event('2', { notes: tag('y', 's1', 'unknown') })]);
    expect(result.creates).toEqual([row('x', '1')]);
  });

  it('различает повторы по времени начала', () => {
    const first = event('r', { recurring: true });
    const second = event('r', { recurring: true, start: at(29, 10), end: at(29, 11) });
    expect(eventKey(first)).not.toBe(eventKey(second));
    expect(parseEventKey(eventKey(second))).toEqual({ eventId: 'r', occurrenceStart: second.start });
    expect(parseEventKey('plain')).toEqual({ eventId: 'plain', occurrenceStart: null });
  });
});
