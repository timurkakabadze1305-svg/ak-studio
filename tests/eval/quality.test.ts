/**
 * Качество разбора на наборах из eval/. Пороги не дают новым правкам сломать старые примеры.
 * Подробный отчёт «до / после»: npm run eval
 */
import { extractContact, isEmptyDraft } from '../../src/domain/contactText';
import { classifyEvent } from '../../src/domain/eventClassifier';
import { parseClientList } from '../../src/domain/listParser';
import {
  eventLine, listLine, report, scoreEvents, scoreLists, type EventCase, type ListCase,
} from '../helpers/metrics';

declare function require(name: string): unknown;

const lists = (name: string) => require(`../../eval/lists.${name}.json`) as ListCase[];
const events = (name: string) => require(`../../eval/events.${name}.json`) as EventCase[];

/** «До»: единственное, что умело приложение, — разобрать один контакт; применяем его построчно. */
const baselineList = (text: string) =>
  text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => extractContact(line))
    .filter((draft) => !isEmptyDraft(draft));

const baselineEvent = (sample: EventCase) => {
  const draft = extractContact(`${sample.summary}\n${sample.description ?? ''}`);
  return { client: !isEmptyDraft(draft), name: draft.name, phone: draft.phone, service: '' };
};

const newEvent = (sample: EventCase) => {
  const guess = classifyEvent(sample);
  return { client: guess.kind === 'client', name: guess.name, phone: guess.phone, service: guess.service };
};

/** Минимумы: F1 разбора списка по всем полям; для событий — точность, полнота и имя. */
const THRESHOLDS = {
  dev: { list: 0.99, precision: 0.99, recall: 0.99, name: 0.99 },
  holdout: { list: 0.97, precision: 0.97, recall: 0.97, name: 0.97 },
  stress: { list: 0.95, precision: 0.99, recall: 0.9, name: 0.9 },
};

describe.each(['dev', 'holdout', 'stress'] as const)('качество разбора: набор %s', (set) => {
  const limit = THRESHOLDS[set];

  it('список клиентов', () => {
    const after = scoreLists(lists(set), (text) => parseClientList(text).clients);
    const before = scoreLists(lists(set), baselineList);
    report([listLine(`ДО    списки ${set}`, before), listLine(`ПОСЛЕ списки ${set}`, after), ...after.errors]);
    expect(after.exact.f1).toBeGreaterThanOrEqual(limit.list);
  });

  it('события календаря', () => {
    const after = scoreEvents(events(set), newEvent);
    const before = scoreEvents(events(set), baselineEvent);
    report([eventLine(`ДО    события ${set}`, before), eventLine(`ПОСЛЕ события ${set}`, after), ...after.errors]);
    expect(after.precision).toBeGreaterThanOrEqual(limit.precision);
    expect(after.recall).toBeGreaterThanOrEqual(limit.recall);
    expect(after.name).toBeGreaterThanOrEqual(limit.name);
  });
});
