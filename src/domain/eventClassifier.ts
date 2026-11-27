/**
 * Событие календаря → запись клиента или личное дело, плюс имя, телефон, username и услуга.
 * Правила объяснимы и работают офлайн. Решения мастера запоминаются (ImportMemory) и важнее правил.
 */
import { stripMetadata } from './metadata';
import { guessPersonName, nameKey, separateGluedWords, toNominative } from './personName';
import { findPhoneSpans, findPhones, stripBidi } from './phone';
import { findUsernames } from './telegram';
import type { ImportMemory } from './types';
import { foldWord, isFirstName, isPatronymic, isServiceTail, isServiceWord, looksLikeSurname } from './words';

export type EventKind = 'client' | 'unsure' | 'skip';

export type EventReason =
  | 'phone' | 'known_client' | 'name_and_service' | 'name' | 'label' | 'remembered'
  | 'unknown_name' | 'service_only' | 'cancelled_title' | 'personal' | 'all_day'
  /** Пустое событие. */
  | 'empty'
  /** Служебное название без человека: «Новое событие», «Бронь», «Запись», «???». */
  | 'service'
  | 'ignored';

export interface EventInput {
  summary: string;
  description?: string;
  /** Событие на весь день или многодневное. */
  allDay?: boolean;
}

export interface ClassifyContext {
  countryCode: string;
  /** Ключи имён уже заведённых клиентов (nameKey). */
  knownNames: ReadonlySet<string>;
  /** Названия услуг мастера. */
  serviceNames: readonly string[];
  memory: ImportMemory;
  /** Номера, которые стоят в описаниях у разных людей (номер мастера или салона): клиенту не приписываются. */
  ignoredPhones?: ReadonlySet<string>;
}

export interface EventGuess {
  kind: EventKind;
  reason: EventReason;
  name: string;
  phone: string;
  telegram: string;
  service: string;
  /** Номер взят из описания, а не из названия события. */
  phoneFromDescription: boolean;
  /** Один ключ у повторяющихся одинаковых названий: решение мастера принимается сразу для всех. */
  groupKey: string;
}

export const EMPTY_CONTEXT: ClassifyContext = {
  countryCode: '+7',
  knownNames: new Set(),
  serviceNames: [],
  memory: { personNames: [], includedTitles: [], ignoredTitles: [] },
};

/** Дела мастера и пометки о занятости. Совпадение — по началу слова. */
const PERSONAL = new RegExp(
  '(?<![\\p{L}])(?:' +
    [
      'обед', 'перерыв', 'выходн', 'отпуск', 'отгул', 'больничн', 'занят(?:о|а)?(?![\\p{L}])', 'свободн', 'окно(?![\\p{L}])',
      'не\\s+(?:записыв|занима|работа|брать)', 'резерв', 'др(?![\\p{L}])', 'д\\.?р\\.', 'день\\s+рожден', 'юбиле',
      'праздни', 'новый\\s+год', 'каникул', 'врач', 'стоматолог', 'поликлиник', 'больниц', 'анализ', 'доктор', 'клиник',
      'гинеколог', 'терапевт', 'ветеринар', 'школ(?:а|у|ы|е|ой|ьн[а-я]{2,3})(?![\\p{L}])', 'садик', 'сад(?![\\p{L}])',
      'собрани', 'забрать', 'отвезти', 'встретить',
      'купить', 'закупк', 'заказать', 'заказ\\s', 'оплат', 'аренд', 'налог', 'банк(?![\\p{L}])', 'доставк', 'поставк', 'поставщик',
      'посылк', 'уборк', 'тренировк', 'фитнес', 'йога', 'спортзал', 'бассейн', 'курс', 'обучени', 'семинар', 'вебинар', 'урок', 'мастер[- ]?класс',
      'репетитор', 'экзамен', 'техосмотр', 'машин(?:а|у|ы|е|ой)?(?![\\p{L}])', 'автосервис', 'шиномонтаж', 'рейс(?![\\p{L}])',
      'именин', 'bday', 'b-day', 'кофе(?![\\p{L}])', 'мфц', 'плат[её]ж', 'кредит', 'аптек', 'мед\\s*осмотр', 'юрист',
      'нотариус', 'нерабоч', 'закрыто', 'техническ',
      'поезд', 'самолет', 'самолёт',
      'билет', 'приезжает', 'приедут', 'уезжа', 'бухгалтер', 'себе(?![\\p{L}])', 'мо[яйёе](?![\\p{L}])', 'мне(?![\\p{L}])',
      'сын(?:а|у|ом|ок)?(?![\\p{L}])', 'дочь', 'дочк', 'ребенк', 'ребёнк', 'позвонить', 'написать', 'отчет', 'отчёт', 'кот(?![\\p{L}])',
      'meeting', 'lunch', 'dinner', 'dentist', 'doctor', 'vacation', 'holiday', 'day\\s*off', 'break(?![\\p{L}])',
      'busy(?![\\p{L}])', 'birthday', 'gym(?![\\p{L}])', 'flight',
    ].join('|') +
    ')',
  'iu',
);

/** «После обеда», «перед тренировкой» — это про время, а не само дело. */
const TIME_PHRASE = /(?<![\p{L}])(?:после|до|перед)\s+(?:обед|врач|школ|садик|тренировк|перерыв|отпуск)\p{L}*/giu;
/** Отмена или неявка, записанные прямо в названии. «Без отмены» сюда не попадает. */
const CANCELLED =
  /(?<![\p{L}])(?:отмен(?:а|[её]н|[её]на|[её]но|[её]ны|ил|ила|или|яю|яется)|отказал(?:ась|ся|ись)|не\s+(?:прид[её]т|приду|приедет|пришла|пришли|приш[её]л|явил(?:ась|ся|ись))|неявка|cancel(?:l?ed)?)(?![\p{L}])/iu;
/** Названия, которые календари и сервисы записи ставят сами (после titleKey). */
const PLACEHOLDER =
  /^(?:без названия|без темы|no title|untitled(?: event)?|нов(?:ое|ая|ый) (?:событие|запись|встреча)|new (?:event|appointment)|событие|event|(?:онлайн )?запись(?: онлайн)?|клиент(?:ка)?|бронь|забронировано|бронирование|блок(?:ировка)?(?: времени)?|busy|appointment|booking)$/;
/** «м/п», «ман+пед» — маникюр и педикюр одной записью. */
const ABBREVIATIONS = /(?<![\p{L}])(?:м\s*[/+]\s*п|ман\s*[/+]\s*пед)(?![\p{L}])/giu;

const MEETING_LINK = /zoom\.us|meet\.google\.com|teams\.microsoft|telemost|whereby\.com/i;
const EMOJI = /[⌀-⏿☀-➿⬀-⯿️‍⃣\u{1F000}-\u{1FAFF}]/gu;
const PRICE_OR_LENGTH =
  /(?<![\p{L}\d])\d[\d\s]{0,8}\s*(?:₽|руб(?:лей|ля|\.)?|р\.?|тг|₸|лари|₾|\$|€|мин(?:ут)?\.?|ч(?:ас(?:а|ов)?)?\.?)(?![\p{L}\d])/giu;
const CLOCK = /(?<!\d)(?:[01]?\d|2[0-3])[:.][0-5]\d(?:\s*[-–—]\s*(?:[01]?\d|2[0-3])[:.][0-5]\d)?(?!\d)/g;
const PREFIX = /^\s*(?:(?:онлайн[- ]?)?запись(?:\s+онлайн)?|клиент(?:ка)?|услуга|appointment|booking)\s*(?:[:—–-]|(?=\s*$))/iu;

function labelled(text: string, labels: string): string {
  const match = new RegExp(`(?<![\\p{L}])(?:${labels})\\s*[:=]\\s*([^\\n]+)`, 'iu').exec(text);
  return match ? match[1]!.trim() : '';
}

function plainDescription(description: string): string {
  return stripBidi(stripMetadata(description))
    .replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ');
}

/** Название события без времени, номеров и цен — ключ группы и памяти. */
export function titleKey(summary: string): string {
  const text = stripBidi(summary).replace(EMOJI, ' ').replace(CLOCK, ' ').replace(PRICE_OR_LENGTH, ' ');
  return foldWord(text.replace(/\+?\d[\d\s()-]{6,}\d/g, ' '))
    .replace(/[^\p{L}\p{M}\d]+/gu, ' ')
    .trim();
}

const capitalizeFirst = (text: string) =>
  /^[a-zа-яё]/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;

/** Куски названия, в которых есть слова услуг: «стрижка + укладка», «чистка лица». */
function findService(title: string, name: string, serviceNames: readonly string[]): string {
  const folded = foldWord(title);
  const own = [...serviceNames]
    .filter((s) => s.trim().length > 2 && foldWord(s) !== 'запись')
    .sort((a, b) => b.length - a.length)
    .find((s) => folded.includes(foldWord(s)));
  if (own) return own;
  const nameWords = new Set(foldWord(name).split(/\s+/).filter(Boolean));
  const parts: string[] = [];
  for (const chunk of title.split(/[,;|/\\()[\]+&:]|\s[-–—]\s|[—–]/)) {
    const words = chunk.split(/\s+/).filter((w) => w && !nameWords.has(foldWord(w)));
    const first = words.findIndex((w) => isServiceWord(w));
    if (first < 0) continue;
    let from = first;
    // «мужская стрижка»: прилагательное перед услугой остаётся частью названия.
    while (from > 0 && isServiceTail(words[from - 1]!) && !/^(?:на|для|и|с|со|по|без|или)$/i.test(words[from - 1]!)) from -= 1;
    let to = first + 1;
    while (to < words.length && (isServiceWord(words[to]!) || isServiceTail(words[to]!))) to += 1;
    while (to > first + 1 && /^(?:на|для|и|с|со|по|без|или)$/i.test(words[to - 1]!)) to -= 1;
    // «записать на коррекцию», «на стрижку» → название услуги в именительном падеже.
    const part = words.slice(from, to).join(' ').toLowerCase().replace(/(ци|пи)ю$/, '$1я').replace(/(стрижк|укладк|чистк|окраск|покраск|завивк|полировк|тонировк|растяжк)у$/, '$1а');
    if (!parts.includes(part)) parts.push(part);
  }
  return capitalizeFirst(parts.join(' + ')).slice(0, 60);
}

const withoutPhones = (line: string) => line.replace(/\+?\d[\d\s()-]{6,}\d/g, ' | ');

const isFamiliar = (words: string[]) =>
  words.some((w) => isFirstName(w) || isPatronymic(w) || (w.length > 4 && looksLikeSurname(w)));

/** Имя в первых строках описания — для событий с названием «Маникюр» или «Запись». */
function nameFromDescription(lines: string[]): string {
  for (const line of lines.slice(0, 3)) {
    const text = withoutPhones(line);
    if (text.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length > 4) continue;
    const { name } = guessPersonName(text);
    if (name && isFamiliar(name.split(' '))) return name;
  }
  return '';
}

/**
 * Услуга из описания: берётся только кусок, который весь состоит из названия услуги.
 * «Педикюр с покрытием» — услуга, а «аллергия на гель» — заметка.
 */
function serviceFromDescription(lines: string[], name: string, serviceNames: readonly string[]): string {
  const own = new Set(serviceNames.map(foldWord));
  const nameWords = new Set(foldWord(name).split(/\s+/).filter(Boolean));
  for (const line of lines.slice(0, 4)) {
    const chunk = withoutPhones(line)
      .split(/[,;|]/)
      .find((part) => {
        // Имя клиента рядом с услугой («Лада коррекция») не мешает.
        const words = part.split(/[^\p{L}-]+/u).filter((w) => w && !nameWords.has(foldWord(w)));
        const onlyService = words.some(isServiceWord) && words.every((w) => isServiceWord(w) || isServiceTail(w));
        return onlyService || own.has(foldWord(part.trim()));
      });
    if (chunk) return findService(chunk, name, serviceNames);
  }
  return '';
}

export function classifyEvent(input: EventInput, context: ClassifyContext = EMPTY_CONTEXT): EventGuess {
  const rawSummary = stripBidi(input.summary ?? '').trim();
  const description = plainDescription(input.description ?? '');
  const lines = description.split('\n').map((l) => l.trim()).filter(Boolean);
  const summaryKey = titleKey(rawSummary);
  const groupKey = summaryKey || titleKey(lines[0] ?? '');

  const telegram = findUsernames(rawSummary)[0] ?? findUsernames(description)[0] ?? '';
  const phoneLine = labelled(description, 'телефон|тел\\.?|номер|phone|моб\\.?');
  const meeting = MEETING_LINK.test(description);
  const own = (text: string) => findPhones(text, context.countryCode).find((p) => !context.ignoredPhones?.has(p));
  const labelledPhone = phoneLine ? own(phoneLine) : undefined;
  const titlePhone = findPhones(rawSummary, context.countryCode)[0];
  // Номера из приглашений на видеовстречу клиентскими не считаются.
  const phone = labelledPhone ?? titlePhone ?? (meeting ? undefined : own(description)) ?? '';

  let title = rawSummary
    .replace(EMOJI, ' ')
    .replace(/@[A-Za-z][\w]{2,31}/g, ' | ')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, ' | ');
  for (const span of [...findPhoneSpans(title, context.countryCode)].reverse()) {
    title = `${title.slice(0, span.start)} | ${title.slice(span.end)}`;
  }
  title = title.replace(CLOCK, ' | ').replace(PRICE_OR_LENGTH, ' | ').replace(PREFIX, ' ');
  title = separateGluedWords(title.replace(ABBREVIATIONS, 'маникюр + педикюр')).replace(/\s+/g, ' ').trim();

  const clientLabel = labelled(description, 'клиент(?:ка)?|имя(?: клиента)?|фио|client|name');
  const labelName = clientLabel ? guessPersonName(clientLabel.split(/[,;]|(?<![\p{L}])тел/iu)[0]!).name : '';
  const serviceLabel = labelled(description, 'услуг[аи]|service');
  const titleWords = title.split(/[^\p{L}-]+/u).filter(Boolean);
  const placeholder = rawSummary !== '' && (!summaryKey || PLACEHOLDER.test(summaryKey));
  /** В названии нет ничего, кроме услуги: человека стоит искать в описании. */
  const bareTitle = placeholder || titleWords.every((w) => isServiceWord(w) || isServiceTail(w));

  let name = labelName || (placeholder ? '' : guessPersonName(title).name);
  // Номер и имя в описании: «89990005007 Зарина».
  if (!name && phone && !meeting) {
    const line = lines.find((l) => findPhones(l, context.countryCode).includes(phone)) ?? '';
    name = guessPersonName(withoutPhones(line)).name;
  }
  if (!name && bareTitle && !meeting) name = nameFromDescription(lines);
  if (name) name = toNominative(name, title, titleWords.some(isServiceWord));

  const titleService =
    findService(title, name, context.serviceNames) ||
    (serviceLabel ? findService(serviceLabel, name, context.serviceNames) || serviceLabel.slice(0, 60) : '');
  // Услуга из описания заполняет поле, но на решение «клиент или нет» не влияет.
  const service =
    titleService || ((name || phone) && !meeting ? serviceFromDescription(lines, name, context.serviceNames) : '');

  const words = name.split(' ').filter(Boolean);
  const knownClient = name !== '' && context.knownNames.has(nameKey(name));
  const remembered = words.length > 0 && context.memory.personNames.includes(foldWord(words[0]!));
  const familiar = isFamiliar(words);
  const reachable = phone !== '' || telegram !== '';

  const result = (kind: EventKind, reason: EventReason): EventGuess => ({
    kind, reason, name, phone, telegram, service, groupKey,
    phoneFromDescription: phone !== '' && phone !== titlePhone,
  });

  if (!rawSummary && !reachable && !name) return result('skip', 'empty');
  if (groupKey && context.memory.ignoredTitles.includes(groupKey)) return result('skip', 'ignored');
  if (groupKey && context.memory.includedTitles.includes(groupKey)) return result('client', 'remembered');
  if (placeholder && !reachable && !name && !titleService) return result('skip', 'service');
  if (input.allDay) return phone ? result('unsure', 'all_day') : result('skip', 'all_day');
  const status = labelled(description, 'статус|status');
  if ((CANCELLED.test(rawSummary) || CANCELLED.test(status)) && (name || reachable || titleService)) {
    return result('unsure', 'cancelled_title');
  }
  // День рождения из контактов часто выглядит как «🎂 Анна».
  if (rawSummary.includes('🎂')) return reachable ? result('unsure', 'personal') : result('skip', 'personal');
  // Фамилия вроде «Докторова» не должна читаться как «доктор»: у известного человека имя из проверки убирается.
  const checked = familiar ? words.reduce((text, w) => text.replace(w, ' '), rawSummary) : rawSummary;
  if (PERSONAL.test(checked)) {
    // С номером в названии или с именем и услугой это может быть клиент («после врача»): решает мастер.
    // Номер клиники в описании «Стоматолога» сам по себе сомнения не вызывает.
    if (titlePhone || (familiar && (reachable || titleService))) return result('unsure', 'personal');
    const onlyTime = familiar && !PERSONAL.test(checked.replace(TIME_PHRASE, ' '));
    return onlyTime ? result('unsure', 'personal') : result('skip', 'personal');
  }
  if (labelName) return result('client', 'label');
  // Запомненное имя убирает сомнение в незнакомом имени, но не превращает личные дела в записи.
  if (remembered) return result('client', 'remembered');
  if (phone) return result('client', 'phone');
  if (telegram) return result('client', 'phone');
  if (knownClient) return result('client', 'known_client');
  if (name && titleService) return result('client', 'name_and_service');
  if (name && familiar) return result('client', 'name');
  if (name) return result('unsure', 'unknown_name');
  if (titleService) return result('unsure', 'service_only');
  return result('skip', 'personal');
}
