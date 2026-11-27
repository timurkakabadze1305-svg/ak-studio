/** Мессенджеры, контакты, буфер обмена и системные настройки. */
import * as Clipboard from 'expo-clipboard';
import * as Contacts from 'expo-contacts/legacy';
import { Directory, File } from 'expo-file-system';
import * as Notifications from 'expo-notifications';
import * as SMS from 'expo-sms';
import { Linking, Platform, Share } from 'react-native';

import { decodeText } from '../domain/decode';
import { LinkBlockedError, UserError } from '../services/errors';
import type { ClipboardGateway, ContactsGateway, FileKind, FilesGateway, Messenger, SystemGateway } from '../services/ports';

export const messenger: Messenger = {
  async open(action) {
    if (action.type === 'share') {
      await this.share(action.text);
      return;
    }
    if (action.type === 'sms') {
      if (!(await SMS.isAvailableAsync())) throw new UserError('На этом устройстве нельзя отправить SMS.');
      // Открывает системные «Сообщения» с номером и текстом; отправляет мастер.
      await SMS.sendSMSAsync([action.phone], action.text);
      return;
    }
    if (action.copyText !== null) await Clipboard.setStringAsync(action.copyText);
    try {
      await Linking.openURL(action.url);
    } catch {
      throw new UserError('Не удалось открыть мессенджер. Проверьте, что он установлен, или выберите «Другое».');
    }
  },

  async share(text) {
    await Share.share({ message: text });
  },

  async call(phone) {
    try {
      await Linking.openURL(`tel:${phone}`);
    } catch {
      throw new UserError('На этом устройстве нельзя позвонить.');
    }
  },
};

export const contacts: ContactsGateway = {
  async pick() {
    // Android читает выбранный контакт из базы и требует разрешения; на iOS системный список работает без него.
    if (Platform.OS === 'android') {
      const permission = await Contacts.requestPermissionsAsync();
      if (permission.status !== 'granted') {
        throw new UserError('Нет доступа к контактам. Разрешите его в настройках телефона.');
      }
    }
    const contact = await Contacts.presentContactPickerAsync();
    if (!contact) return null;
    const name =
      contact.name || [contact.firstName, contact.middleName, contact.lastName].filter(Boolean).join(' ') || '';
    const numbers = [...(contact.phoneNumbers ?? [])].sort(
      (a, b) => Number(/mobile|iphone|cell/i.test(b.label ?? '')) - Number(/mobile|iphone|cell/i.test(a.label ?? '')),
    );
    return { name, phones: numbers.map((p) => p.number ?? '').filter(Boolean) };
  },
};

const MIME: Record<FileKind, string[]> = {
  // Разные приложения помечают .ics, .csv и .json по-разному, поэтому есть и общие типы.
  calendar: ['text/calendar', 'text/*', 'application/octet-stream'],
  list: ['text/*', 'text/vcard', 'application/csv', 'application/vnd.ms-excel', 'application/octet-stream'],
  backup: ['application/json', 'text/*', 'application/octet-stream'],
};

const FETCH_TIMEOUT_MS = 30_000;

export const files: FilesGateway = {
  async pickText(kind) {
    const picked = await File.pickFileAsync({ mimeTypes: MIME[kind] });
    if (picked.canceled) return null;
    return { name: picked.result.name, text: decodeText(await picked.result.bytes()) };
  },

  async saveText(name, text, mimeType) {
    let folder: Directory;
    try {
      folder = await Directory.pickDirectoryAsync();
    } catch {
      return 'cancelled';
    }
    await folder.createFile(name, mimeType).write(text);
    return 'saved';
  },

  async fetchText(url) {
    // Без предела зависшая ссылка держала бы кнопки переноса занятыми.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(url, { signal: abort.signal });
      if (response.ok) return await response.text();
    } catch {
      throw new LinkBlockedError();
    } finally {
      clearTimeout(timer);
    }
    throw new UserError(`Ссылка не открылась (ошибка ${response.status}). Проверьте, что она скопирована целиком и не отозвана.`);
  },

  async openLink(url) {
    await Linking.openURL(url);
  },
};

export const clipboard: ClipboardGateway = {
  async read() {
    return Clipboard.getStringAsync();
  },
  async write(text) {
    await Clipboard.setStringAsync(text);
  },
};

export const system: SystemGateway = {
  platform: Platform.OS === 'ios' ? 'ios' : 'android',
  async hasExactAlarms() {
    if (Platform.OS !== 'android') return true;
    return (await Notifications.getExactAlarmPermissionsAsync()).granted;
  },
  async requestExactAlarms() {
    if (Platform.OS !== 'android') return true;
    return (await Notifications.requestExactAlarmPermissionsAsync()).granted;
  },
  async openAppSettings() {
    await Linking.openSettings();
  },
};
