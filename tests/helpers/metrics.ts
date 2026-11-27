/** Метрики разбора списков и событий календаря на наборах из eval/. */

declare const process: { env: Record<string, string | undefined>; stdout: { write(text: string): void } };

/** Печатает отчёт только по команде «npm run eval». Мимо console: Jest иногда прячет его вывод. */
export function report(lines: string[]): void {
  if (process.env.npm_lifecycle_event === 'eval') process.stdout.write(`\n${lines.join('\n')}\n`);
}

export interface ListCase {
  text: string;
  /** [имя, телефон, username] каждого клиента; пустой список — в тексте клиентов нет. */
  expected: string[][];
}

export interface EventCase {
  summary: string;
  description?: string;
  allDay?: boolean;
  client: boolean;
  name?: string;
  phone?: string;
  service?: string;
  /** Спорный случай: не добавлять само, но показать мастеру в «Проверьте, это клиенты?». */
  review?: boolean;
}

export interface ParsedPerson {
  name: string;
  phone: string;
  telegram: string;
}

export interface EventGuess {
  client: boolean;
  name: string;
  phone: string;
  service: string;
  /** Событие попало в «под вопросом». */
  review?: boolean;
}

const norm = (value: string) => value.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
const ratio = (part: number, whole: number) => (whole ? part / whole : 1);
export const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

export interface ListReport {
  /** Найден ли человек (по телефону, username или имени). */
  found: { precision: number; recall: number };
  /** Все три поля совпали. */
  exact: { precision: number; recall: number; f1: number };
  cases: number;
  people: number;
  errors: string[];
}

export function scoreLists(cases: ListCase[], parse: (text: string) => ParsedPerson[]): ListReport {
  let expectedTotal = 0;
  let predictedTotal = 0;
  let found = 0;
  let exact = 0;
  const errors: string[] = [];
  for (const sample of cases) {
    const predicted = parse(sample.text);
    const left = [...predicted];
    expectedTotal += sample.expected.length;
    predictedTotal += predicted.length;
    let ok = predicted.length === sample.expected.length;
    for (const [name = '', phone = '', telegram = ''] of sample.expected) {
      const same = (p: ParsedPerson) =>
        norm(p.name) === norm(name) && p.phone === phone && p.telegram.toLowerCase() === telegram.toLowerCase();
      const near = (p: ParsedPerson) =>
        (phone !== '' && p.phone === phone) ||
        (telegram !== '' && p.telegram.toLowerCase() === telegram.toLowerCase()) ||
        (name !== '' && norm(p.name) === norm(name));
      let index = left.findIndex(same);
      if (index >= 0) exact += 1;
      else {
        ok = false;
        index = left.findIndex(near);
      }
      if (index >= 0) {
        found += 1;
        left.splice(index, 1);
      }
    }
    if (!ok) {
      errors.push(
        `${JSON.stringify(sample.text)} → ${JSON.stringify(predicted.map((p) => [p.name, p.phone, p.telegram]))}`,
      );
    }
  }
  const precision = ratio(exact, predictedTotal);
  const recall = ratio(exact, expectedTotal);
  return {
    found: { precision: ratio(found, predictedTotal), recall: ratio(found, expectedTotal) },
    exact: { precision, recall, f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0 },
    cases: cases.length,
    people: expectedTotal,
    errors,
  };
}

export interface EventReport {
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  /** Доли верных имени, телефона и услуги среди настоящих записей клиентов. */
  name: number;
  phone: number;
  service: number;
  confusion: { tp: number; fp: number; fn: number; tn: number };
  /** Спорные случаи: сколько всего, сколько показано на проверку, сколько спрятано или добавлено само. */
  review: { total: number; shown: number };
  /** Верный исход из трёх: клиент / на проверку / не клиент. */
  outcome: number;
  errors: string[];
}

export function scoreEvents(cases: EventCase[], guess: (sample: EventCase) => EventGuess): EventReport {
  const c = { tp: 0, fp: 0, fn: 0, tn: 0 };
  let names = 0;
  let phones = 0;
  let phoneTotal = 0;
  let services = 0;
  let serviceTotal = 0;
  let clients = 0;
  const review = { total: 0, shown: 0 };
  let right = 0;
  const errors: string[] = [];
  for (const sample of cases) {
    const result = guess(sample);
    if (sample.client) c[result.client ? 'tp' : 'fn'] += 1;
    else c[result.client ? 'fp' : 'tn'] += 1;
    const problems: string[] = [];
    if (result.client !== sample.client) problems.push(sample.client ? 'пропущен клиент' : 'лишний клиент');
    if (sample.review) {
      review.total += 1;
      if (result.review) review.shown += 1;
      else if (!result.client) problems.push('спорный случай спрятан в пропущенные');
    }
    if (sample.review ? result.review : result.client === sample.client) right += 1;
    if (sample.client) {
      clients += 1;
      if (result.client && norm(result.name) === norm(sample.name ?? '')) names += 1;
      else if (result.client) problems.push(`имя «${result.name}»`);
      if (sample.phone) {
        phoneTotal += 1;
        if (result.client && result.phone === sample.phone) phones += 1;
        else if (result.client) problems.push(`телефон «${result.phone}»`);
      }
      if (sample.service) {
        serviceTotal += 1;
        if (result.client && norm(result.service).includes(norm(sample.service))) services += 1;
        else if (result.client) problems.push(`услуга «${result.service}»`);
      }
    }
    if (problems.length) errors.push(`${JSON.stringify(sample.summary)}: ${problems.join(', ')}`);
  }
  const precision = ratio(c.tp, c.tp + c.fp);
  const recall = ratio(c.tp, c.tp + c.fn);
  return {
    accuracy: ratio(c.tp + c.tn, cases.length),
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    name: ratio(names, clients),
    phone: ratio(phones, phoneTotal),
    service: ratio(services, serviceTotal),
    confusion: c,
    review,
    outcome: ratio(right, cases.length),
    errors,
  };
}

export function listLine(label: string, r: ListReport): string {
  return (
    `${label}: примеров ${r.cases}, клиентов ${r.people} | найдено: точность ${percent(r.found.precision)}, ` +
    `полнота ${percent(r.found.recall)} | все поля верны: точность ${percent(r.exact.precision)}, ` +
    `полнота ${percent(r.exact.recall)}, F1 ${percent(r.exact.f1)}`
  );
}

export function eventLine(label: string, r: EventReport): string {
  const { tp, fp, fn, tn } = r.confusion;
  return (
    `${label}: верных ответов ${percent(r.accuracy)} | клиент: точность ${percent(r.precision)}, ` +
    `полнота ${percent(r.recall)}, F1 ${percent(r.f1)} (TP ${tp}, FP ${fp}, FN ${fn}, TN ${tn}) | ` +
    `имя ${percent(r.name)}, телефон ${percent(r.phone)}, услуга ${percent(r.service)}` +
    (r.review.total ? ` | спорные показаны: ${r.review.shown}/${r.review.total}, верный исход из трёх ${percent(r.outcome)}` : '')
  );
}
