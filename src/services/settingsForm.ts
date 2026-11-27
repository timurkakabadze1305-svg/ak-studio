/** Проверка настроек перед сохранением. */
import { parseTime, minutesToTime } from '../domain/dates';
import { newId } from '../domain/id';
import type { ReminderKind, ReminderRule, Settings } from '../domain/types';
import { UserError } from './errors';

export const OFFSET_UNITS = [
  { id: 'min', title: 'мин', factor: 1 },
  { id: 'hour', title: 'ч', factor: 60 },
  { id: 'day', title: 'дн', factor: 24 * 60 },
] as const;

export type OffsetUnit = (typeof OFFSET_UNITS)[number]['id'];

export interface RuleForm {
  id: string;
  amount: string;
  unit: OffsetUnit;
  kind: ReminderKind;
  enabled: boolean;
}

export function toRuleForm(rule: ReminderRule): RuleForm {
  const unit = [...OFFSET_UNITS].reverse().find((u) => rule.offsetMin > 0 && rule.offsetMin % u.factor === 0) ?? OFFSET_UNITS[0];
  return { id: rule.id, amount: String(rule.offsetMin / unit.factor), unit: unit.id, kind: rule.kind, enabled: rule.enabled };
}

export function newRuleForm(): RuleForm {
  return { id: newId(), amount: '2', unit: 'hour', kind: 'master', enabled: true };
}

export interface SettingsForm {
  rules: RuleForm[];
  settings: Settings;
}

export function buildSettings({ rules, settings }: SettingsForm): Settings {
  const reminderRules = rules.map((rule): ReminderRule => {
    const amount = Number(rule.amount.trim());
    const factor = OFFSET_UNITS.find((u) => u.id === rule.unit)!.factor;
    const offsetMin = amount * factor;
    if (!Number.isInteger(amount) || amount < 1 || offsetMin > 30 * 24 * 60) {
      throw new UserError('Срок напоминания — целое число от 1 минуты до 30 дней.');
    }
    return { id: rule.id, offsetMin, kind: rule.kind, enabled: rule.enabled };
  });

  const time = (value: string, label: string) => {
    const minutes = parseTime(value);
    if (minutes === null) throw new UserError(`${label}: введите время в виде ЧЧ:ММ.`);
    return minutesToTime(minutes);
  };
  const quietHours = {
    enabled: settings.quietHours.enabled,
    from: time(settings.quietHours.from, 'Начало тихих часов'),
    to: time(settings.quietHours.to, 'Конец тихих часов'),
  };
  const workStart = time(settings.workStart, 'Начало рабочего дня');
  const workEnd = time(settings.workEnd, 'Конец рабочего дня');
  if (parseTime(workEnd)! <= parseTime(workStart)!) {
    throw new UserError('Рабочий день должен заканчиваться позже, чем начинается.');
  }
  const countryCode = `+${settings.countryCode.replace(/\D/g, '')}`;
  if (countryCode.length < 2 || countryCode.length > 4) throw new UserError('Код страны — от 1 до 3 цифр, например +7.');
  if (!settings.template.trim()) throw new UserError('Шаблон сообщения не может быть пустым.');

  return { ...settings, reminderRules, quietHours, workStart, workEnd, countryCode };
}
