import { expandCalendar, looksLikeCalendar, parseIcs } from '../../src/domain/ics';

const calendar = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n');
const event = (...lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n');
const FROM = new Date(Date.UTC(2026, 0, 1));
const TO = new Date(Date.UTC(2027, 0, 1));
const expand = (text: string, from = FROM, to = TO) => expandCalendar(parseIcs(text), from, to);
const starts = (text: string) => expand(text).map((o) => o.start.toISOString());

describe('разбор .ics', () => {
  it('склеивает перенесённые строки, снимает экранирование и не путает событие с напоминанием внутри него', () => {
    const text = calendar(
      'X-WR-CALNAME:Записи салона',
      event(
        'UID:1',
        'SUMMARY:Анна — маникюр\\, пед',
        ' икюр',
        'DESCRIPTION:Клиент: Анна\\nТелефон: +79990001122',
        'DTSTART:20261201T110000Z',
        'DTEND:20261201T123000Z',
        'BEGIN:VALARM',
        'DESCRIPTION:Напоминание',
        'SUMMARY:Не это',
        'END:VALARM',
      ),
    );
    expect(parseIcs(text).name).toBe('Записи салона');
    const [first] = expand(text);
    expect(first).toMatchObject({
      key: '1',
      summary: 'Анна — маникюр, педикюр',
      description: 'Клиент: Анна\nТелефон: +79990001122',
      allDay: false,
      cancelled: false,
    });
    expect(first!.end.getTime() - first!.start.getTime()).toBe(90 * 60_000);
  });

  it('переводит часовой пояс TZID в точный момент времени', () => {
    expect(starts(calendar(event('UID:1', 'DTSTART;TZID=Europe/Moscow:20261201T140000')))).toEqual(['2026-12-01T11:00:00.000Z']);
    expect(starts(calendar(event('UID:1', 'DTSTART;TZID="Asia/Tbilisi":20261201T140000')))).toEqual(['2026-12-01T10:00:00.000Z']);
  });

  it('неизвестный пояс (Outlook) берётся из описания VTIMEZONE', () => {
    const zone = [
      'BEGIN:VTIMEZONE', 'TZID:Custom Standard Time', 'BEGIN:STANDARD', 'DTSTART:16010101T000000',
      'TZOFFSETFROM:+0500', 'TZOFFSETTO:+0500', 'END:STANDARD', 'END:VTIMEZONE',
    ].join('\r\n');
    expect(starts(calendar(zone, event('UID:1', 'DTSTART;TZID=Custom Standard Time:20261201T140000')))).toEqual([
      '2026-12-01T09:00:00.000Z',
    ]);
  });

  it('время по часам не сдвигается при переходе на летнее время', () => {
    const text = calendar(event('UID:1', 'DTSTART;TZID=Europe/Berlin:20261020T100000', 'RRULE:FREQ=WEEKLY;COUNT=2'));
    expect(starts(text)).toEqual(['2026-10-20T08:00:00.000Z', '2026-10-27T09:00:00.000Z']);
  });

  it('еженедельные повторы: дни, исключение, перенос и отмена одного повтора', () => {
    const text = calendar(
      event('UID:w', 'SUMMARY:Катя брови', 'DTSTART:20261102T100000Z', 'RRULE:FREQ=WEEKLY;BYDAY=MO,TH;COUNT=6', 'EXDATE:20261105T100000Z'),
      event('UID:w', 'SUMMARY:Катя брови', 'RECURRENCE-ID:20261109T100000Z', 'DTSTART:20261110T150000Z'),
      event('UID:w', 'SUMMARY:Катя брови', 'RECURRENCE-ID:20261112T100000Z', 'DTSTART:20261112T100000Z', 'STATUS:CANCELLED'),
    );
    const result = expand(text);
    expect(result.map((o) => [o.start.toISOString().slice(0, 16), o.cancelled])).toEqual([
      ['2026-11-02T10:00', false],
      ['2026-11-10T15:00', false],
      ['2026-11-12T10:00', true],
      ['2026-11-16T10:00', false],
      ['2026-11-19T10:00', false],
    ]);
    // Ключ перенесённого повтора строится по исходному времени: повторный импорт его узнает.
    expect(new Set(result.map((o) => o.key)).size).toBe(5);
    expect(result[1]!.key).toContain('20261109');
  });

  it('ежемесячно «последняя пятница», интервал и UNTIL', () => {
    expect(
      starts(calendar(event('UID:m', 'DTSTART:20261030T090000Z', 'RRULE:FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20261231T000000Z'))),
    ).toEqual(['2026-10-30T09:00:00.000Z', '2026-11-27T09:00:00.000Z', '2026-12-25T09:00:00.000Z']);
    expect(starts(calendar(event('UID:d', 'DTSTART:20261101T090000Z', 'RRULE:FREQ=DAILY;INTERVAL=10;COUNT=3')))).toEqual([
      '2026-11-01T09:00:00.000Z', '2026-11-11T09:00:00.000Z', '2026-11-21T09:00:00.000Z',
    ]);
  });

  it('старые бесконечные повторы разворачиваются только в окне, COUNT считается с начала', () => {
    const endless = calendar(event('UID:e', 'DTSTART:20150105T090000Z', 'RRULE:FREQ=WEEKLY'));
    const window = expand(endless, new Date(Date.UTC(2026, 10, 1)), new Date(Date.UTC(2026, 11, 1)));
    expect(window).toHaveLength(5);
    expect(starts(calendar(event('UID:c', 'DTSTART:20150105T090000Z', 'RRULE:FREQ=WEEKLY;COUNT=10')))).toEqual([]);
  });

  it('помечает события на весь день и многодневные, понимает DURATION', () => {
    const [day, trip, timed] = expand(
      calendar(
        event('UID:a', 'DTSTART;VALUE=DATE:20261201'),
        event('UID:b', 'DTSTART:20261202T090000Z', 'DTEND:20261204T090000Z'),
        event('UID:c', 'DTSTART:20261205T090000Z', 'DURATION:PT1H45M'),
      ),
    );
    expect(day!.allDay).toBe(true);
    expect(trip!.allDay).toBe(true);
    expect(timed!.end.getTime() - timed!.start.getTime()).toBe(105 * 60_000);
  });

  it('не принимает за календарь веб-страницу', () => {
    expect(looksLikeCalendar('<!doctype html><html></html>')).toBe(false);
    expect(looksLikeCalendar(calendar())).toBe(true);
  });
});
