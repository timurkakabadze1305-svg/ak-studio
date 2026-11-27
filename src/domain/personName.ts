/** Выделение имени человека из короткой строки списка или названия события. */
import {
  foldWord, isFirstName, isRoleWord, isServiceTail, isServiceWord, isStopWord, looksLikeSurname, NAME_PARTICLES,
  splitNameFromService,
} from './words';

export interface NameGuess {
  /** Пустая строка — имя не найдено. */
  name: string;
  /** Всё остальное содержательное: услуга, пометки в скобках и т. п. */
  rest: string[];
}

const WORD = /^\p{L}[\p{L}\p{M}'’-]*\.?$/u;
/**
 * Письменности без заглавных букв: грузинская (её не «поднимаем» — заглавные там особый шрифт),
 * иврит, арабская и прочие буквы без регистра.
 */
const CASELESS = /^[ა-ჿ֐-ۿ\p{Lo}]/u;
const MAX_WORDS = 4;

const isCapital = (word: string) => /^\p{Lu}/u.test(word) || CASELESS.test(word);
/** Услуги, их уточнения («свадебный макияж») и служебные слова именем не бывают. */
const isExcluded = (word: string) => isStopWord(word) || isServiceWord(word) || isServiceTail(word);

/** «АННА-МАРИЯ» и «анна-мария» → «Анна-Мария»; смешанный регистр не меняется. */
export function capitalizeName(word: string): string {
  if (CASELESS.test(word) || NAME_PARTICLES.has(foldWord(word))) return CASELESS.test(word) ? word : word.toLowerCase();
  const shout = word.length > 2 && word === word.toUpperCase();
  const base = shout ? word.toLowerCase() : word;
  return base.replace(/(^|-)(\p{Ll})/gu, (_m, dash: string, letter: string) => dash + letter.toUpperCase());
}

/** Имя в начале набора слов: сколько слов оно занимает. */
function takeName(words: string[], from: number): number {
  const first = words[from]!;
  const capitalFirst = isCapital(first);
  const shout = first.length > 1 && first === first.toUpperCase() && !CASELESS.test(first);
  let count = 1;
  while (count < MAX_WORDS && from + count < words.length) {
    const word = words[from + count]!;
    if (!WORD.test(word)) break;
    const folded = foldWord(word);
    if (NAME_PARTICLES.has(folded)) {
      count += 1;
      continue;
    }
    // Инициал («Анна П.», «Элина Р») берётся, даже если буква совпадает с коротким служебным словом.
    if (/^\p{Lu}\.?$/u.test(word) && capitalFirst) {
      count += 1;
      continue;
    }
    if (isExcluded(word) || word.replace(/\./g, '').length < 2) break;
    const previousIsParticle = NAME_PARTICLES.has(foldWord(words[from + count - 1]!));
    if (capitalFirst && !shout) {
      if (!isCapital(word) && !previousIsParticle) break;
    } else if (!capitalFirst) {
      // Весь текст строчными: продолжаем только на фамилию, второе имя или имя после «мама», «тётя».
      const afterRole = count === 1 && isRoleWord(first) && isCapital(word);
      if (!afterRole && !looksLikeSurname(word) && !isFirstName(word)) break;
    }
    count += 1;
  }
  return count;
}

const UNDERSCORE = /(?<=[\p{Script=Cyrillic}\p{Script=Georgian}]{2})_(?=[\p{Script=Cyrillic}\p{Script=Georgian}]{2})/gu;
const DOTTED = /([\p{Script=Cyrillic}\p{Script=Georgian}]{2,})\.(?=([\p{Script=Cyrillic}\p{Script=Georgian}]{2,}))/gu;

/**
 * «Марина.педикюр», «Лена_брови», «Анна-маникюр» → отдельные слова.
 * Точка делит только рядом с услугой или именем: «ул.Ленина», домены и «Анна-Мария» не меняются.
 */
export function separateGluedWords(text: string): string {
  return text
    .replace(UNDERSCORE, ' ')
    .replace(DOTTED, (match, left: string, right: string) =>
      [left, right].some((w) => isServiceWord(w) || isFirstName(w)) ? `${left} ` : match,
    )
    .replace(/[\p{L}\p{M}'’]+(?:-[\p{L}\p{M}'’]+)+/gu, splitNameFromService);
}

/**
 * Ищет имя в тексте, из которого уже убраны телефоны, ссылки и username.
 * Берётся первый подходящий фрагмент; услуги и служебные слова перед именем пропускаются.
 */
export function guessPersonName(text: string): NameGuess {
  const rest: string[] = [];
  const withoutBrackets = separateGluedWords(text).replace(/[([{]([^()[\]{}]*)[)\]}]/g, (_m, inner: string) => {
    if (inner.trim()) rest.push(inner.trim());
    return ' | ';
  });
  const chunks = withoutBrackets
    .split(/[,;|\t:/\\()[\]{}<>«»"+*&!?=•·#№]|\s-+\s|\s-+|-+\s|[—–―]/)
    .map((c) => c.trim())
    .filter(Boolean);

  let name = '';
  for (const chunk of chunks) {
    const words = chunk.split(/\s+/).filter(Boolean);
    if (name) {
      rest.push(chunk);
      continue;
    }
    let start = -1;
    for (let i = 0; i < words.length; i += 1) {
      const word = words[i]!;
      if (!WORD.test(word) || isExcluded(word) || word.replace(/\./g, '').length < 2) continue;
      const next = words[i + 1];
      const relative = isRoleWord(word) && next !== undefined && WORD.test(next) && (isCapital(next) || isFirstName(next));
      // Внутри фразы со строчной буквы имя не начинается, если это не известное имя.
      if (!relative && !isCapital(word) && !isFirstName(word) && !(i === 0 && words.length === 1)) continue;
      start = i;
      break;
    }
    if (start < 0) {
      rest.push(chunk);
      continue;
    }
    const length = takeName(words, start);
    name = words
      .slice(start, start + length)
      .map((w) => (/^\p{L}\.?$/u.test(w) ? w.toUpperCase() : capitalizeName(w.replace(/(\p{L}{2,})\.$/u, '$1'))))
      .join(' ')
      .replace(/-+$/, '');
    const before = words.slice(0, start).join(' ');
    const after = words.slice(start + length).join(' ');
    if (before) rest.push(before);
    if (after) rest.push(after);
  }
  return { name, rest };
}

/** «Записала Олю», «позвонить Милу»: имя стоит в винительном падеже. */
const BOOKING_VERB =/(?<![\p{L}])(?:(?:пере)?запис|позвон|набрать|напис|жд(?:у|ем|ём)(?![\p{L}]))/iu;

/**
 * «для Софьи», «маникюр Ольге», «записала Олю» → имя в именительном падеже, если оно есть в словаре.
 * Незнакомые имена не меняются.
 */
export function toNominative(name: string, text: string, hasService: boolean): string {
  const [first = '', ...rest] = name.split(' ');
  if (isFirstName(first)) return name;
  const genitive = new RegExp(`(?<![\\p{L}])(?:для|у|телефон|номер)\\s+${first}`, 'iu').test(text);
  const accusative = BOOKING_VERB.test(text);
  if (!genitive && !accusative && !hasService) return name;
  const endings: [RegExp, string][] = genitive
    ? [[/[ыи]$/i, 'а'], [/и$/i, 'я'], [/е$/i, 'а'], [/е$/i, 'я']]
    : [[/е$/i, 'а'], [/е$/i, 'я'], [/ии$/i, 'ия'], [/у$/i, 'а'], [/ю$/i, 'я']];
  for (const [ending, replacement] of endings) {
    const option = first.replace(ending, replacement);
    if (option !== first && isFirstName(option)) return [option, ...rest].join(' ');
  }
  return name;
}

/** Ключ сравнения имён: без регистра, «ё», точек и порядка слов («Петрова Анна» = «Анна Петрова»). */
export function nameKey(name: string): string {
  return foldWord(name.replace(/\./g, ' '))
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}
