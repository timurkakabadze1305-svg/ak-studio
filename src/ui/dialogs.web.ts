import { errorMessage } from '../services/errors';

export function showError(error: unknown): void {
  window.alert(`Ошибка: ${errorMessage(error)}`);
}

export function confirm(title: string, message: string, _accept = 'Да', _destructive = false): Promise<boolean> {
  return Promise.resolve(window.confirm(`${title}\n\n${message}`));
}

export function confirmDuplicate(duplicateName: string): Promise<'cancel' | 'open' | 'save'> {
  const openExisting = window.confirm(
    `Такой клиент уже есть: ${duplicateName} — тот же телефон или username.\n\nНажмите «ОК», чтобы открыть существующую карточку, или «Отмена», чтобы выбрать другое действие.`,
  );
  if (openExisting) return Promise.resolve('open');
  const saveSeparate = window.confirm('Сохранить этого клиента как отдельную карточку?');
  return Promise.resolve(saveSeparate ? 'save' : 'cancel');
}
