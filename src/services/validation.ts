/** Проверка форм клиента и услуги. */
import { isCurrencyCode, type CurrencyCode } from '../domain/currency';
import { newId } from '../domain/id';
import { normalizePhone } from '../domain/phone';
import { normalizeUsername } from '../domain/telegram';
import type { Client, Service } from '../domain/types';
import { UserError } from './errors';

export interface ClientForm {
  name: string;
  phone: string;
  telegram: string;
  notes: string;
}

export function buildClient(form: ClientForm, countryCode: string, existing?: Client | null): Client {
  const name = form.name.trim().replace(/\s+/g, ' ');
  if (!name) throw new UserError('Укажите имя клиента.');
  let phone = '';
  if (form.phone.trim()) {
    const normalized = normalizePhone(form.phone, countryCode);
    if (!normalized) throw new UserError('Номер телефона не распознан. Пример: +7 912 345-67-89.');
    phone = normalized;
  }
  let telegram = '';
  if (form.telegram.trim()) {
    const normalized = normalizeUsername(form.telegram);
    if (!normalized) throw new UserError('Username Telegram: латинские буквы, цифры и «_», не короче 4 знаков.');
    telegram = normalized;
  }
  return {
    id: existing?.id ?? newId(),
    createdAt: existing?.createdAt ?? Date.now(),
    name,
    phone,
    telegram,
    notes: form.notes.trim(),
  };
}

export interface ServiceForm {
  name: string;
  duration: string;
  price: string;
  currency?: CurrencyCode;
  preparation: string;
}

export function buildService(form: ServiceForm, existing?: Service | null): Service {
  const name = form.name.trim().replace(/\s+/g, ' ');
  if (!name) throw new UserError('Укажите название услуги.');
  const duration = Number(form.duration.trim());
  if (!Number.isInteger(duration) || duration < 5 || duration > 24 * 60) {
    throw new UserError('Длительность — целое число минут от 5 до 1440.');
  }
  const priceText = form.price.replace(/[\s₽₾$₴]/g, '').replace(',', '.');
  let price: number | null = null;
  if (priceText) {
    price = Number(priceText);
    if (!/^\d+(\.\d{1,2})?$/.test(priceText) || price > 1_000_000_000) {
      throw new UserError('Цена — число, например 1500. Оставьте поле пустым, чтобы не указывать цену.');
    }
  }
  const currency = isCurrencyCode(form.currency) ? form.currency : existing?.currency;
  return {
    id: existing?.id ?? newId(),
    name,
    durationMin: duration,
    price,
    ...(currency ? { currency } : {}),
    preparation: form.preparation.trim(),
    archived: false,
  };
}
