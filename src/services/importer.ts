/**
 * Перенос клиентов и записей: из календаря (.ics / webcal) и из вставленного списка.
 * Сначала строится план (его и показывает предпросмотр), потом он же выполняется.
 * Повторный импорт того же источника ничего не задваивает.
 */
import { ClientIndex, displayName, fillBlanks } from '../domain/clientMatch';
import { addDays, startOfDay } from '../domain/dates';
import { classifyEvent, type EventGuess, type EventKind, type EventReason } from '../domain/eventClassifier';
import { appointmentKey, eventKey, eventTitle, occurrenceOf } from '../domain/events';
import { hashString, newId } from '../domain/id';
import { expandCalendar, looksLikeCalendar, parseIcs, type Occurrence } from '../domain/ics';
import { parseClientList, type ParsedList, type SharedContact } from '../domain/listParser';
import { parseMetadata, stripMetadata, withMetadata } from '../domain/metadata';
import { nameKey } from '../domain/personName';
import { formatPhone } from '../domain/phone';
import type { Appointment, CalendarEvent, Client, ImportMemory, Service, Settings } from '../domain/types';
import { foldWord } from '../domain/words';
import type { Store } from '../data/store';
import { UserError } from './errors';
import type { CalendarGateway, EventDraft } from './ports';

export const IMPORT_PAST_DAYS = 730;
export const IMPORT_FUTURE_DAYS = 400;
export const DEFAULT_SERVICE = 'Запись';
const NOTES_LIMIT = 500;
const MEMORY_LIMIT = 2000;

/** Прочитанный календарь: разбирается один раз, а план пересчитывается при каждом переключателе. */
export interface CalendarSource {
  name: string;
  occurrences: Occurrence[];
  /** Повреждённые и оборванные события, которые прочитать не удалось. */
  broken: number;
}

/** Общая группа для пустых и служебных событий без названия: один переключатель вместо сотни. */
export const BLANK_GROUP = ' blank';
/** С такого числа разных людей номер из описаний считается номером мастера или салона. */
const SHARED_PHONE_PEOPLE = 3;

export interface CalendarChoices {
  /** Решения мастера по группам одинаковых событий, если они отличаются от предложенных. */
  include: Record<string, boolean>;
  includePast: boolean;
  /** Привязывать «Катя» к единственной «Кате Смирновой». */
  linkSimilar: boolean;
}

export const DEFAULT_CHOICES: CalendarChoices = { include: {}, includePast: true, linkSimilar: false };

export interface ImportGroup {
  key: string;
  /** Название первого такого события. */
  title: string;
  count: number;
  kind: EventKind;
  reason: EventReason;
  selected: boolean;
  /** Сколько событий группы будет перенесено: в одной группе решения могут различаться. */
  selectedCount: number;
  clientName: string;
}

export interface SimilarName {
  name: string;
  clientName: string;
  count: number;
}

export interface CalendarCounts {
  clientsNew: number;
  clientsExisting: number;
  appointmentsNew: number;
  /** События, уже лежащие в календаре телефона: привязываются без создания копии. */
  linked: number;
  /** Перенесены в исходном календаре. */
  updated: number;
  cancelled: number;
  /** Уже перенесены раньше. */
  existing: number;
  /** Личные дела и всё, что мастер не отметил. */
  skipped: number;
}

export interface CalendarPreview {
  total: number;
  groups: ImportGroup[];
  similar: SimilarName[];
  counts: CalendarCounts;
  broken: number;
  /** Номера из описаний, повторяющиеся у разных людей: клиентам не присвоены. */
  sharedPhones: string[];
}

export interface ListItem {
  state: 'new' | 'update' | 'exists';
  client: Client;
}

export interface ListPreview {
  items: ListItem[];
  fresh: number;
  updated: number;
  existing: number;
  withoutPhone: number;
  /** Повторы внутри самого текста. */
  merged: number;
  skipped: string[];
  /** Разные имена с одним номером или username объединены в одну карточку. */
  shared: SharedContact[];
}

type Action =
  | { type: 'create'; occurrence: Occurrence; uid: string; client: Client; service: Service }
  | { type: 'link'; occurrence: Occurrence; uid: string; client: Client; service: Service; event: CalendarEvent }
  | { type: 'update'; occurrence: Occurrence; appointment: Appointment; event: CalendarEvent }
  | { type: 'cancel'; appointment: Appointment; event: CalendarEvent };

interface Plan {
  calendarId: string;
  settings: Settings;
  preview: CalendarPreview;
  actions: Action[];
  clients: Client[];
  services: Service[];
  memory: ImportMemory;
}

const minute = (date: Date) => Math.floor(date.getTime() / 60_000);
const stamp = (date: Date) => minute(date).toString(36);
const fold = (text: string) => foldWord(text).replace(/\s+/g, ' ').trim();

/** Один и тот же визит из того же календаря всегда получает один и тот же ID записи. */
export function importUid(key: string): string {
  return `imp${hashString(key)}z${hashString([...key].reverse().join(''))}`;
}

export function readCalendar(text: string, now: Date): CalendarSource {
  if (!looksLikeCalendar(text)) {
    throw new UserError(
      'Это не файл календаря. Нужна ссылка или файл в формате iCal (.ics): в Google Календаре — ' +
        '«Настройки календаря» → «Закрытый адрес в формате iCal».',
    );
  }
  const calendar = parseIcs(text);
  if (!calendar.events.length && calendar.broken) {
    throw new UserError(
      'Ни одно событие не прочиталось: текст обрезан или в событиях нет даты начала. ' +
        'Вставьте всё — от строки BEGIN:VEVENT до END:VEVENT — или выберите файл целиком.',
    );
  }
  const occurrences = expandCalendar(calendar, addDays(now, -IMPORT_PAST_DAYS), addDays(now, IMPORT_FUTURE_DAYS));
  return { name: calendar.name, occurrences, broken: calendar.broken };
}

/** «Анна», «Анна П.» и «Анна Петрова» — один человек; считаются только имена без общих слов. */
function countPeople(names: Iterable<string>): number {
  const people: Set<string>[] = [];
  for (const name of names) {
    const words = nameKey(name).split(' ').filter((w) => w.length > 1);
    if (!words.length) continue;
    const found = people.find((p) => words.some((w) => p.has(w)));
    if (found) words.forEach((w) => found.add(w));
    else people.push(new Set(words));
  }
  return people.length;
}

/** Номер мастера или салона, приписанный к описаниям: иначе разные люди слились бы в одного клиента. */
function sharedPhones(guesses: Iterable<EventGuess>): Set<string> {
  const names = new Map<string, Set<string>>();
  for (const guess of guesses) {
    if (!guess.phoneFromDescription || !guess.name) continue;
    names.set(guess.phone, (names.get(guess.phone) ?? new Set()).add(guess.name));
  }
  return new Set([...names].filter(([, own]) => countPeople(own) >= SHARED_PHONE_PEOPLE).map(([phone]) => phone));
}

/** webcal:// и http:// → https://. */
export function normalizeCalendarUrl(input: string): string {
  const text = input.trim().replace(/^<|>$/g, '');
  const found = /(?:webcals?|https?):\/\/\S+/i.exec(text)?.[0] ?? text;
  const url = found.replace(/^(?:webcals?|http):\/\//i, 'https://');
  if (!/^https:\/\/[^\s/]+\.[^\s/]+\/?\S*$/i.test(url)) {
    throw new UserError('Вставьте ссылку на календарь: она начинается с webcal:// или https://.');
  }
  if (/calendar\.google\.com\/calendar\/(?:u\/\d+\/)?(?:embed|r)(?:[/?]|$)|calendar\.google\.com\/calendar[^\s]*[?&]cid=/i.test(url)) {
    throw new UserError(
      'Это ссылка на страницу календаря, а не на файл. В настройках Google Календаря скопируйте ' +
        '«Закрытый адрес в формате iCal» — он заканчивается на .ics.',
    );
  }
  return url;
}

function remember(list: string[], value: string, on: boolean): string[] {
  if (!value) return list;
  const rest = list.filter((v) => v !== value);
  return on ? [...rest, value].slice(-MEMORY_LIMIT) : rest;
}

export class ImportService {
  constructor(
    private readonly store: Store,
    private readonly calendar: CalendarGateway,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ── Список клиентов ───────────────────────────────────────────────

  /** План импорта списка без записи в базу. */
  planList(parsed: ParsedList, existing: Client[]): ListPreview {
    const copies = existing.map((c) => ({ ...c }));
    const index = new ClientIndex(copies);
    const current = new Map(copies.map((c) => [c.id, c]));
    const items = new Map<string, ListItem>();
    const createdAt = this.now().getTime();
    // Сначала записи с контактами: одиночные имена затем присоединяются к ним, а не наоборот.
    const ordered = [...parsed.clients].sort((a, b) => Number(!(a.phone || a.telegram)) - Number(!(b.phone || b.telegram)));
    let merged = parsed.merged;
    const shared = [...parsed.shared];

    for (let record of ordered) {
      const found = index.find(record);
      if (!found) {
        const client: Client = {
          id: newId(), createdAt, name: displayName(record), phone: record.phone,
          telegram: record.telegram, notes: record.notes,
        };
        index.add(client);
        current.set(client.id, client);
        items.set(client.id, { state: 'new', client });
        continue;
      }
      const latest = current.get(found.id)!;
      // Совпал номер, а имена разные: объединяем, но имя не теряем и сообщаем мастеру.
      const ownWords = nameKey(latest.name).split(' ');
      if (
        record.name && nameKey(record.name) && latest.name !== displayName({ ...latest, name: '' }) &&
        !nameKey(record.name).split(' ').some((w) => ownWords.includes(w))
      ) {
        const contact = record.phone ? formatPhone(record.phone) : `@${record.telegram}`;
        shared.push({ kept: latest.name, other: record.name, contact });
        record = { ...record, notes: [record.notes, `также: ${record.name}`].filter(Boolean).join(', ') };
      }
      const next = fillBlanks(latest, record);
      current.set(found.id, next);
      index.add(Object.assign(found, next));
      const before = items.get(found.id);
      if (before) {
        merged += 1;
        const state = before.state === 'exists' && next !== latest ? 'update' : before.state;
        items.set(found.id, { state, client: next });
      } else items.set(found.id, { state: next === latest ? 'exists' : 'update', client: next });
    }

    const list = [...items.values()];
    const count = (state: ListItem['state']) => list.filter((i) => i.state === state).length;
    return {
      items: list,
      fresh: count('new'),
      updated: count('update'),
      existing: count('exists'),
      withoutPhone: list.filter((i) => !i.client.phone).length,
      merged,
      skipped: parsed.skipped,
      shared,
    };
  }

  async previewList(text: string): Promise<ListPreview> {
    const [settings, existing] = await Promise.all([this.store.getSettings(), this.store.listClients()]);
    return this.planList(parseClientList(text, settings.countryCode), existing);
  }

  async importList(text: string): Promise<ListPreview> {
    // План строится заново по свежей базе: между предпросмотром и нажатием она могла измениться.
    const preview = await this.previewList(text);
    await this.store.batch(async () => {
      for (const item of preview.items) {
        if (item.state !== 'exists') await this.store.saveClient(item.client);
      }
    });
    return preview;
  }

  // ── Календарь ───────────────────────────────────────────────────

  private async targetCalendar(): Promise<{ calendarId: string; settings: Settings }> {
    const settings = await this.store.getSettings();
    const calendarId = settings.calendarId;
    if (!calendarId) throw new UserError('Сначала выберите календарь записей.');
    if ((await this.calendar.getPermission()) !== 'granted') {
      throw new UserError('Нет доступа к календарю. Разрешите его в настройках телефона.');
    }
    const found = (await this.calendar.listCalendars()).find((c) => c.id === calendarId);
    if (!found) throw new UserError('Выбранный календарь не найден. Выберите другой в настройках.');
    if (!found.writable) throw new UserError('Выбранный календарь доступен только для чтения.');
    return { calendarId, settings };
  }

  private async plan(source: CalendarSource, choices: CalendarChoices): Promise<Plan> {
    const { calendarId, settings } = await this.targetCalendar();
    const now = this.now();
    const [clients, services, appointments, events] = await Promise.all([
      this.store.listClients(),
      this.store.listServices(),
      this.store.listAllAppointments(),
      this.calendar.getEvents(calendarId, addDays(now, -IMPORT_PAST_DAYS - 1), addDays(now, IMPORT_FUTURE_DAYS + 1)),
    ]);

    const context = {
      countryCode: settings.countryCode,
      knownNames: new Set(clients.map((c) => nameKey(c.name))),
      serviceNames: services.map((s) => s.name),
      memory: settings.importMemory,
    };
    const today = startOfDay(now);
    const occurrences = source.occurrences.filter((o) => choices.includePast || o.start >= today);
    const classify = (ignoredPhones: ReadonlySet<string>) =>
      new Map<Occurrence, EventGuess>(
        occurrences.map((o) => [
          o,
          classifyEvent({ summary: o.summary, description: o.description, allDay: o.allDay }, { ...context, ignoredPhones }),
        ]),
      );
    let guesses = classify(new Set());
    const salonPhones = sharedPhones(guesses.values());
    if (salonPhones.size) guesses = classify(salonPhones);

    const rank: Record<EventKind, number> = { unsure: 0, client: 1, skip: 2 };
    const weight: Record<EventKind, number> = { skip: 0, unsure: 1, client: 2 };
    const groups = new Map<string, ImportGroup>();
    /** Ключи, по которым решение мастера можно запомнить: у них есть настоящее название. */
    const titled = new Set<string>();
    const groupOf = (o: Occurrence) => {
      const guess = guesses.get(o)!;
      if (guess.groupKey) return guess.groupKey;
      return guess.reason === 'empty' || guess.reason === 'service' ? BLANK_GROUP : o.key;
    };
    const isSelected = (o: Occurrence) => choices.include[groupOf(o)] ?? guesses.get(o)!.kind === 'client';
    for (const o of occurrences) {
      if (o.cancelled) continue;
      const guess = guesses.get(o)!;
      const key = groupOf(o);
      if (guess.groupKey) titled.add(key);
      const selected = Number(isSelected(o));
      const group = groups.get(key);
      if (group) {
        group.count += 1;
        group.selectedCount += selected;
        // Одно название, разные описания: группа показывается по самому уверенному совпадению.
        if (weight[guess.kind] > weight[group.kind]) {
          Object.assign(group, {
            kind: guess.kind, reason: guess.reason, clientName: guess.name,
            selected: choices.include[key] ?? guess.kind === 'client',
          });
        }
      } else {
        groups.set(key, {
          key, title: o.summary || '(без названия)', count: 1, kind: guess.kind, reason: guess.reason,
          selected: choices.include[key] ?? guess.kind === 'client', selectedCount: selected, clientName: guess.name,
        });
      }
    }

    // Если у имени в календаре ровно один номер, события без номера относятся к тому же человеку.
    const phonesByName = new Map<string, Set<string>>();
    for (const o of occurrences) {
      const guess = guesses.get(o)!;
      const key = nameKey(guess.name);
      if (!key || !guess.phone || !isSelected(o)) continue;
      phonesByName.set(key, (phonesByName.get(key) ?? new Set()).add(guess.phone));
    }

    const index = new ClientIndex(clients.map((c) => ({ ...c })));
    const originals = new ClientIndex(clients);
    const planned = new Map<string, Client>(clients.map((c) => [c.id, c]));
    const changedClients = new Set<string>();
    const createdClients = new Set<string>();
    const similar = new Map<string, SimilarName>();
    const serviceByName = new Map<string, Service>();
    for (const s of [...services].sort((a, b) => Number(b.archived) - Number(a.archived))) serviceByName.set(fold(s.name), s);
    const newServices = new Set<Service>();

    const appointmentByUid = new Map(appointments.map((a) => [a.uid, a]));
    const appointmentByKey = new Map(
      appointments.filter((a) => a.calendarId === calendarId).map((a) => [appointmentKey(a), a]),
    );
    const eventById = new Map(events.map((e) => [eventKey(e), e]));
    const eventsByMinute = new Map<number, CalendarEvent[]>();
    for (const e of events) {
      if (e.cancelled) continue;
      eventsByMinute.set(minute(e.start), [...(eventsByMinute.get(minute(e.start)) ?? []), e]);
    }

    const counts: CalendarCounts = {
      clientsNew: 0, clientsExisting: 0, appointmentsNew: 0, linked: 0, updated: 0, cancelled: 0, existing: 0, skipped: 0,
    };
    const actions: Action[] = [];
    const taken = new Set<CalendarEvent>();
    const seen = new Set<string>();
    const used = new Set<string>();

    const resolveClient = (guess: EventGuess, title: string): Client => {
      const key = nameKey(guess.name);
      const phones = phonesByName.get(key);
      const hint = {
        name: guess.name || (guess.phone || guess.telegram ? '' : title.trim() || 'Клиент без имени'),
        phone: guess.phone || (phones?.size === 1 ? [...phones][0]! : ''),
        telegram: guess.telegram,
      };
      let found = index.find(hint);
      if (!found && !hint.phone && !hint.telegram) {
        const close = originals.similar(hint.name);
        if (close) {
          const entry = similar.get(key) ?? { name: hint.name, clientName: close.name, count: 0 };
          similar.set(key, { ...entry, count: entry.count + 1 });
          if (choices.linkSimilar) found = index.find(close) ?? null;
        }
      }
      if (!found) {
        const client: Client = {
          id: newId(), createdAt: now.getTime(), name: displayName(hint), phone: hint.phone,
          telegram: hint.telegram, notes: '',
        };
        index.add(client);
        planned.set(client.id, client);
        createdClients.add(client.id);
        return client;
      }
      const latest = planned.get(found.id)!;
      const next = fillBlanks(latest, hint);
      if (next !== latest) {
        planned.set(found.id, next);
        index.add(Object.assign(found, next));
        changedClients.add(found.id);
      }
      return next;
    };

    const resolveService = (guess: EventGuess, o: Occurrence): Service => {
      const name = guess.service || DEFAULT_SERVICE;
      const found = serviceByName.get(fold(name));
      if (found) return found;
      const duration = Math.round((o.end.getTime() - o.start.getTime()) / 60_000);
      const service: Service = {
        id: newId(), name, durationMin: Math.min(24 * 60, Math.max(5, duration)), price: null,
        preparation: '', archived: false,
      };
      serviceByName.set(fold(name), service);
      newServices.add(service);
      return service;
    };

    // Сначала события с номером: так у клиента сразу появляются контакты.
    const ordered = [...occurrences].sort((a, b) => Number(!guesses.get(a)!.phone) - Number(!guesses.get(b)!.phone));
    for (const o of ordered) {
      const uid = importUid(o.key);
      const imported = appointmentByUid.get(uid);
      if (imported) {
        counts.existing += 1;
        if (imported.status !== 'scheduled') continue;
        const event =
          eventById.get(appointmentKey(imported)) ?? (await this.calendar.getEvent(imported.eventId).catch(() => null));
        if (!event) continue;
        // Переносим изменения источника, только если мастер сам эту запись не менял.
        const source_ = parseMetadata(event.notes)?.src;
        if (source_ !== stamp(event.start)) continue;
        if (o.cancelled) {
          actions.push({ type: 'cancel', appointment: imported, event });
          counts.cancelled += 1;
          counts.existing -= 1;
        } else if (stamp(o.start) !== source_) {
          actions.push({ type: 'update', occurrence: o, appointment: imported, event });
          counts.updated += 1;
          counts.existing -= 1;
        }
        continue;
      }
      if (o.cancelled || !isSelected(o)) {
        counts.skipped += 1;
        continue;
      }

      const guess = guesses.get(o)!;
      const sameTime = (eventsByMinute.get(minute(o.start)) ?? []).filter((e) => !taken.has(e));
      // Тот же визит уже есть в календаре: по метке, названию или клиенту.
      const twin = sameTime.find(
        (e) => parseMetadata(e.notes)?.uid === uid || (o.summary !== '' && fold(e.title) === fold(o.summary)),
      );
      if (twin && appointmentByKey.has(eventKey(twin))) {
        taken.add(twin);
        counts.existing += 1;
        continue;
      }
      const client = resolveClient(guess, o.summary);
      const sameClient = sameTime.find((e) => appointmentByKey.get(eventKey(e))?.clientId === client.id);
      const duplicate = `${minute(o.start)}|${client.id}`;
      if (sameClient || seen.has(duplicate)) {
        counts.existing += 1;
        continue;
      }
      seen.add(duplicate);
      used.add(client.id);
      const service = resolveService(guess, o);
      const event = twin ?? sameTime.find((e) => !appointmentByKey.has(eventKey(e)) && fold(e.title) === fold(eventTitle(client.name, service.name)));
      if (event) {
        taken.add(event);
        actions.push({ type: 'link', occurrence: o, uid, client, service, event });
        counts.linked += 1;
      } else {
        actions.push({ type: 'create', occurrence: o, uid, client, service });
        counts.appointmentsNew += 1;
      }
    }

    counts.clientsNew = [...used].filter((id) => createdClients.has(id)).length;
    counts.clientsExisting = used.size - counts.clientsNew;

    // Клиенты и услуги сохраняются, только если на них есть хотя бы одна запись.
    const usedServices = new Set(actions.flatMap((a) => (a.type === 'create' || a.type === 'link' ? [a.service.id] : [])));
    const clientsToSave = [...used]
      .filter((id) => createdClients.has(id) || changedClients.has(id))
      .map((id) => planned.get(id)!);

    let memory = settings.importMemory;
    for (const group of groups.values()) {
      const choice = choices.include[group.key];
      if (choice === undefined || choice === (group.kind === 'client') || !titled.has(group.key)) continue;
      const name = foldWord(group.clientName.split(' ')[0] ?? '');
      memory = {
        // Имя запоминается, только когда приложение сомневалось именно в нём.
        personNames: choice && group.reason === 'unknown_name' ? remember(memory.personNames, name, true) : memory.personNames,
        includedTitles: remember(memory.includedTitles, group.key, choice),
        ignoredTitles: remember(memory.ignoredTitles, group.key, !choice),
      };
    }

    return {
      calendarId,
      settings,
      actions,
      clients: clientsToSave,
      services: [...newServices].filter((s) => usedServices.has(s.id)),
      memory,
      preview: {
        total: occurrences.length,
        groups: [...groups.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || b.count - a.count),
        similar: [...similar.values()],
        counts,
        broken: source.broken,
        sharedPhones: [...salonPhones].map(formatPhone),
      },
    };
  }

  async previewCalendar(source: CalendarSource, choices: CalendarChoices = DEFAULT_CHOICES): Promise<CalendarPreview> {
    return (await this.plan(source, choices)).preview;
  }

  async importCalendar(source: CalendarSource, choices: CalendarChoices = DEFAULT_CHOICES): Promise<CalendarPreview> {
    const plan = await this.plan(source, choices);
    await this.store.batch(async () => {
      for (const service of plan.services) await this.store.saveService(service);
      for (const client of plan.clients) await this.store.saveClient(client);

      const creates = plan.actions.filter((a): a is Extract<Action, { type: 'create' }> => a.type === 'create');
      const drafts = creates.map((a): EventDraft => {
        const title = eventTitle(a.client.name, a.service.name);
        return {
          title,
          notes: this.notes(a.occurrence, title, a.uid, a.client.id, a.service.id),
          start: a.occurrence.start,
          end: a.occurrence.end,
        };
      });
      let ids: string[] = [];
      if (this.calendar.createEvents) ids = await this.calendar.createEvents(plan.calendarId, drafts);
      for (let i = 0; i < creates.length; i += 1) {
        const action = creates[i]!;
        // Запись сохраняется сразу после события: обрыв не оставит много событий без записей.
        const eventId = ids[i] ?? (await this.calendar.createEvent(plan.calendarId, drafts[i]!));
        await this.store.saveAppointment({
          uid: action.uid, eventId, occurrence: '', calendarId: plan.calendarId,
          clientId: action.client.id, serviceId: action.service.id, status: 'scheduled',
        });
      }

      for (const action of plan.actions) {
        if (action.type === 'link') {
          const { event, occurrence, uid, client, service } = action;
          // Повторяющееся событие телефона не переписываем: метка легла бы на всю серию.
          if (!event.recurring) {
            await this.calendar.updateEvent(event.id, {
              notes: withMetadata(event.notes, {
                clientId: client.id, serviceId: service.id, uid, src: stamp(occurrence.start),
              }),
            });
          }
          await this.store.saveAppointment({
            uid, eventId: event.id, occurrence: occurrenceOf(event), calendarId: plan.calendarId,
            clientId: client.id, serviceId: service.id, status: 'scheduled',
          });
        } else if (action.type === 'update') {
          const { event, occurrence, appointment } = action;
          await this.calendar.updateEvent(event.id, {
            start: occurrence.start,
            end: occurrence.end,
            notes: withMetadata(event.notes, {
              clientId: appointment.clientId, serviceId: appointment.serviceId, uid: appointment.uid,
              src: stamp(occurrence.start),
            }),
          });
        } else if (action.type === 'cancel') {
          await this.calendar.deleteEvent(action.event.id);
          await this.store.saveAppointment({ ...action.appointment, status: 'cancelled' });
        }
      }

      await this.store.saveSettings({ ...(await this.store.getSettings()), importMemory: plan.memory });
    });
    return plan.preview;
  }

  private notes(o: Occurrence, title: string, uid: string, clientId: string, serviceId: string): string {
    const description = stripMetadata(o.description);
    const text = [fold(o.summary) === fold(title) ? '' : o.summary, description]
      .filter(Boolean)
      .join('\n')
      .slice(0, NOTES_LIMIT);
    return withMetadata(text, { clientId, serviceId, uid, src: stamp(o.start) });
  }
}
