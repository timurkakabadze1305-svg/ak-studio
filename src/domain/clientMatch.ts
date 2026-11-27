/** Защита от дублей: поиск уже заведённого клиента по номеру, username и имени. */
import { nameKey } from './personName';
import { formatPhone } from './phone';
import type { Client } from './types';

export interface ClientHint {
  name: string;
  phone: string;
  telegram: string;
}

const compatible = (client: Client, hint: ClientHint) =>
  (!hint.phone || !client.phone || client.phone === hint.phone) &&
  (!hint.telegram || !client.telegram || client.telegram.toLowerCase() === hint.telegram.toLowerCase());

export class ClientIndex {
  private readonly byPhone = new Map<string, Client>();
  private readonly byTelegram = new Map<string, Client>();
  private readonly byName = new Map<string, Client[]>();
  private readonly byWord = new Map<string, Client[]>();

  constructor(clients: Iterable<Client> = []) {
    for (const client of clients) this.add(client);
  }

  /** Добавляет клиента или обновляет его контакты после дополнения. */
  add(client: Client): void {
    if (client.phone && !this.byPhone.has(client.phone)) this.byPhone.set(client.phone, client);
    const telegram = client.telegram.toLowerCase();
    if (telegram && !this.byTelegram.has(telegram)) this.byTelegram.set(telegram, client);
    const key = nameKey(client.name);
    if (!key) return;
    const named = this.byName.get(key) ?? [];
    if (named.includes(client)) return;
    this.byName.set(key, [...named, client]);
    for (const word of key.split(' ')) this.byWord.set(word, [...(this.byWord.get(word) ?? []), client]);
  }

  /**
   * Номер и username однозначны. По имени клиент совпадает, только если контакты не противоречат
   * и подходящий кандидат один (двух разных «Анн» приложение не объединяет).
   */
  find(hint: ClientHint): Client | null {
    const byPhone = hint.phone ? this.byPhone.get(hint.phone) : undefined;
    if (byPhone) return byPhone;
    const byTelegram = hint.telegram ? this.byTelegram.get(hint.telegram.toLowerCase()) : undefined;
    if (byTelegram && compatible(byTelegram, hint)) return byTelegram;

    const key = nameKey(hint.name);
    if (!key) return null;
    const named = (this.byName.get(key) ?? []).filter((c) => compatible(c, hint));
    if (named.length === 1) return named[0]!;
    if (named.length > 1) {
      const bare = named.filter((c) => !c.phone && !c.telegram);
      return bare.length === 1 ? bare[0]! : null;
    }
    // «Анна П.» — это «Анна Петрова», если такая одна.
    const words = key.split(' ');
    const initial = words.length === 2 ? words.find((w) => w.length === 1) : undefined;
    const first = words.find((w) => w.length > 1);
    if (!initial || !first) return null;
    const matches = (this.byWord.get(first) ?? []).filter(
      (c) => compatible(c, hint) && nameKey(c.name).split(' ').some((w) => w !== first && w.startsWith(initial)),
    );
    return matches.length === 1 ? matches[0]! : null;
  }

  /** Одно имя («Катя») и единственный клиент с ним и фамилией: похоже, но решает мастер. */
  similar(name: string): Client | null {
    const key = nameKey(name);
    if (!key || key.includes(' ')) return null;
    const matches = this.byWord.get(key) ?? [];
    return matches.length === 1 && nameKey(matches[0]!.name) !== key ? matches[0]! : null;
  }
}

/** Имя для карточки, когда в источнике есть только номер или username. */
export function displayName(hint: ClientHint): string {
  return hint.name || (hint.phone ? formatPhone(hint.phone) : hint.telegram ? `@${hint.telegram}` : '');
}

const isPlaceholder = (client: Client) =>
  (client.phone !== '' && client.name === formatPhone(client.phone)) ||
  (client.telegram !== '' && client.name === `@${client.telegram}`);

/** Дополняет только пустые поля: то, что мастер уже внёс, не перезаписывается. */
export function fillBlanks(client: Client, extra: ClientHint & { notes?: string }): Client {
  const notes = (extra.notes ?? '').trim();
  const next: Client = {
    ...client,
    name: isPlaceholder(client) && extra.name ? extra.name : client.name,
    phone: client.phone || extra.phone,
    telegram: client.telegram || extra.telegram,
    notes: !notes || client.notes.includes(notes) ? client.notes : client.notes ? `${client.notes}\n${notes}` : notes,
  };
  const same =
    next.name === client.name && next.phone === client.phone && next.telegram === client.telegram && next.notes === client.notes;
  return same ? client : next;
}
