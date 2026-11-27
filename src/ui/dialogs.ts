import { Alert } from 'react-native';

import { errorMessage } from '../services/errors';

export function showError(error: unknown): void {
  Alert.alert('Ошибка', errorMessage(error));
}

export function confirm(title: string, message: string, accept = 'Да', destructive = false): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: 'Отмена', style: 'cancel', onPress: () => resolve(false) },
        { text: accept, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export function confirmDuplicate(duplicateName: string): Promise<'cancel' | 'open' | 'save'> {
  return new Promise((resolve) => {
    Alert.alert(
      'Такой клиент уже есть',
      `${duplicateName} — тот же телефон или username.`,
      [
        { text: 'Отмена', style: 'cancel', onPress: () => resolve('cancel') },
        { text: 'Открыть его', onPress: () => resolve('open') },
        { text: 'Сохранить отдельно', onPress: () => resolve('save') },
      ],
      { cancelable: true, onDismiss: () => resolve('cancel') },
    );
  });
}
