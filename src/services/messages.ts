/** Текст сообщения клиенту: дата и время — из календаря, цена и подготовка — из карточки услуги сейчас. */
import { GREETING_TEMPLATE, SHORT_TEMPLATE } from '../domain/defaults';
import { renderTemplate } from '../domain/template';
import type { Client, MessageType } from '../domain/types';
import type { Store } from '../data/store';
import type { AgendaItem, AgendaService } from './agenda';
import { UserError } from './errors';

export interface ComposedMessage {
  client: Client;
  /** null — сообщение без привязки к записи. */
  item: AgendaItem | null;
  text: string;
}

export class MessageService {
  constructor(
    private readonly store: Store,
    private readonly agenda: AgendaService,
  ) {}

  async compose(input: { eventKey?: string; clientId?: string; type: MessageType }): Promise<ComposedMessage> {
    const settings = await this.store.getSettings();
    let item: AgendaItem | null = null;
    if (input.eventKey) {
      item = await this.agenda.find(input.eventKey);
      if (!item) throw new UserError('Запись не найдена в календаре: возможно, её перенесли или отменили.');
    }
    const clientId = item?.client?.id ?? input.clientId;
    const client = clientId ? await this.store.getClient(clientId) : null;
    if (!client) throw new UserError('У этой записи нет клиента. Привяжите событие к клиенту.');

    const template = !item
      ? GREETING_TEMPLATE
      : input.type === 'client_reminder'
        ? settings.template
        : SHORT_TEMPLATE;
    const text = renderTemplate(template, {
      name: client.name,
      start: item?.event.start ?? null,
      service: item?.service?.name ?? item?.event.title ?? '',
      price: item?.service?.price ?? null,
      currency: item?.appointment?.currency ?? item?.service?.currency ?? settings.currency,
      preparation: item?.service?.preparation ?? '',
    });
    return { client, item, text };
  }
}
