/** Спорные случаи импорта: нестандартные номера, слитные строки, пустые и служебные события. */
import { classifyEvent } from '../../src/domain/eventClassifier';
import { parseClientList } from '../../src/domain/listParser';
import { eventLine, listLine, report, scoreEvents, scoreLists, type EventCase, type ListCase } from '../helpers/metrics';

declare function require(name: string): unknown;

const guess = (sample: EventCase) => {
  const g = classifyEvent(sample);
  return { client: g.kind === 'client', review: g.kind === 'unsure', name: g.name, phone: g.phone, service: g.service };
};

/** Пороги не дают новым правкам сломать уже разобранные случаи. */
describe.each(['edge', 'edge-holdout', 'edge-fresh'] as const)('спорные случаи: набор %s', (set) => {
  it('список клиентов', () => {
    const result = scoreLists(require(`../../eval/lists.${set}.json`) as ListCase[], (text) => parseClientList(text).clients);
    report([listLine(`СПИСКИ ${set}`, result), ...result.errors]);
    expect(result.exact.f1).toBeGreaterThanOrEqual(0.99);
  });

  it('события календаря', () => {
    const result = scoreEvents(require(`../../eval/events.${set}.json`) as EventCase[], guess);
    report([eventLine(`СОБЫТИЯ ${set}`, result), ...result.errors]);
    expect(result.precision).toBeGreaterThanOrEqual(0.99);
    expect(result.recall).toBeGreaterThanOrEqual(0.99);
    expect(result.name).toBeGreaterThanOrEqual(0.99);
    expect(result.phone).toBeGreaterThanOrEqual(0.99);
    expect(result.service).toBeGreaterThanOrEqual(0.99);
    expect(result.outcome).toBeGreaterThanOrEqual(0.99);
  });
});
