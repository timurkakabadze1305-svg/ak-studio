/** Каналы отправки. Приложение только открывает мессенджер — «Отправить» нажимает мастер. */
import { phoneDigits } from './phone';
import type { ChannelId } from './types';

export const CHANNELS: { id: ChannelId; title: string }[] = [
  { id: 'sms', title: 'SMS' },
  { id: 'whatsapp', title: 'WhatsApp' },
  { id: 'telegram', title: 'Telegram' },
  { id: 'viber', title: 'Viber' },
  { id: 'other', title: 'Другое' },
];

export type ChannelAction =
  | { type: 'sms'; phone: string; text: string }
  /** copyText — текст дополнительно кладётся в буфер: мессенджер может не подставить его сам. */
  | { type: 'url'; url: string; copyText: string | null }
  | { type: 'share'; text: string };

export interface Recipient {
  phone: string;
  telegram: string;
}

/** Почему канал нельзя использовать для этого клиента; null — можно. */
export function channelProblem(channel: ChannelId, recipient: Recipient): string | null {
  if ((channel === 'sms' || channel === 'whatsapp') && !recipient.phone) return 'Нет номера телефона';
  return null;
}

export function buildChannelAction(channel: ChannelId, recipient: Recipient, text: string): ChannelAction {
  const problem = channelProblem(channel, recipient);
  if (problem) throw new Error(problem);
  const encoded = encodeURIComponent(text);
  switch (channel) {
    case 'sms':
      return { type: 'sms', phone: recipient.phone, text };
    case 'whatsapp':
      return { type: 'url', url: `https://wa.me/${phoneDigits(recipient.phone)}?text=${encoded}`, copyText: null };
    case 'telegram':
      return recipient.telegram
        ? { type: 'url', url: `https://t.me/${recipient.telegram}?text=${encoded}`, copyText: text }
        : { type: 'share', text };
    case 'viber':
      return { type: 'url', url: `viber://forward?text=${encoded}`, copyText: text };
    case 'other':
      return { type: 'share', text };
  }
}
