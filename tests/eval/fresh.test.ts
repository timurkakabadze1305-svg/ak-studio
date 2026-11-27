/**
 * «Свежий» набор составлен после всех правок. Первый, ничем не подстроенный замер 27.11.2026
 * (оценка для новых данных): списки F1 89.7%, события точность 94.1%, полнота 100%.
 * Затем две найденные ошибки исправлены, и набор стал обычной защитой от поломок.
 */
import { classifyEvent } from '../../src/domain/eventClassifier';
import { parseClientList } from '../../src/domain/listParser';
import { eventLine, listLine, report, scoreEvents, scoreLists, type EventCase, type ListCase } from '../helpers/metrics';

declare function require(name: string): unknown;

it('свежий набор', () => {
  const list = scoreLists(require('../../eval/lists.fresh.json') as ListCase[], (text) => parseClientList(text).clients);
  const events = require('../../eval/events.fresh.json') as EventCase[];
  const event = scoreEvents(events, (sample) => {
    const guess = classifyEvent(sample);
    return { client: guess.kind === 'client', name: guess.name, phone: guess.phone, service: guess.service };
  });
  const unsure = events.filter((e) => classifyEvent(e).kind === 'unsure');
  report([
    listLine('СВЕЖИЙ списки', list), ...list.errors, eventLine('СВЕЖИЙ события', event), ...event.errors,
    `под вопросом: ${unsure.map((e) => `${e.summary}${e.client ? ' (клиент)' : ''}`).join('; ')}`,
  ]);
  expect(list.exact.f1).toBeGreaterThanOrEqual(0.93);
  expect(event.precision).toBeGreaterThanOrEqual(0.99);
  expect(event.recall).toBeGreaterThanOrEqual(0.99);
});
