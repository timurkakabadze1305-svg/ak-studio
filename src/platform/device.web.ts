/** Веб-адаптеры мессенджеров, контактов, буфера обмена и системных настроек для PWA. */
import { decodeText } from '../domain/decode';
import { LinkBlockedError, UserError } from '../services/errors';
import type { ClipboardGateway, ContactsGateway, FileKind, FilesGateway, Messenger, SystemGateway } from '../services/ports';

async function copyTextFallback(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Переходим к резервному способу через textarea.
    }
  }
  if (typeof document === 'undefined') return;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
  }
}

export const messenger: Messenger = {
  async open(action) {
    if (action.type === 'share') {
      await this.share(action.text);
      return;
    }
    if (action.type === 'sms') {
      await copyTextFallback(action.text);
      const url = `sms:${encodeURIComponent(action.phone)}?body=${encodeURIComponent(action.text)}`;
      window.location.href = url;
      return;
    }
    if (action.copyText !== null) {
      await copyTextFallback(action.copyText);
    }
    const opened = window.open(action.url, '_blank', 'noopener,noreferrer');
    if (!opened) {
      window.location.href = action.url;
    }
  },

  async share(text) {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ text });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    await copyTextFallback(text);
    window.alert('Текст сообщения скопирован в буфер обмена.');
  },

  async call(phone) {
    window.location.href = `tel:${phone}`;
  },
};

interface WebContactResult {
  name?: string[];
  tel?: string[];
}

export const contacts: ContactsGateway = {
  async pick() {
    const nav = navigator as Navigator & {
      contacts?: { select: (props: string[], opts?: { multiple?: boolean }) => Promise<WebContactResult[]> };
    };
    if (!nav.contacts || typeof nav.contacts.select !== 'function') {
      throw new UserError(
        'Выбор из адресной книги поддерживается только в Chrome на Android. Используйте «Из буфера» или ввод вручную.',
      );
    }
    try {
      const selected = await nav.contacts.select(['name', 'tel'], { multiple: false });
      const first = selected[0];
      if (!first) return null;
      return {
        name: first.name?.[0] ?? '',
        phones: (first.tel ?? []).filter(Boolean),
      };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
      throw new UserError('Не удалось получить контакт из адресной книги браузера.');
    }
  },
};

const ACCEPT: Record<FileKind, string> = {
  // iOS не знает .ics по расширению без MIME-типа, поэтому перечислены оба.
  calendar: '.ics,.ical,.ifb,text/calendar',
  list: '.csv,.tsv,.txt,.vcf,.vcard,text/csv,text/plain,text/vcard,text/tab-separated-values',
  backup: '.json,application/json',
};
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30_000;

function isAppleMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

export const files: FilesGateway = {
  pickText(kind) {
    // Диалог открывается сразу, до любых await: иначе браузер сочтёт это не нажатием пользователя.
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = ACCEPT[kind];
      input.style.display = 'none';
      const finish = () => input.remove();
      input.addEventListener('cancel', () => {
        finish();
        resolve(null);
      });
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        finish();
        if (!file) {
          resolve(null);
          return;
        }
        if (file.size > MAX_FILE_BYTES) {
          reject(new UserError('Файл слишком большой (больше 25 МБ).'));
          return;
        }
        file.arrayBuffer().then(
          (buffer) => resolve({ name: file.name, text: decodeText(new Uint8Array(buffer)) }),
          () => reject(new UserError('Не удалось прочитать файл.')),
        );
      });
      document.body.appendChild(input);
      input.click();
    });
  },

  async saveText(name, text, mimeType) {
    // На iPhone скачивание из установленного приложения ненадёжно: сначала системное «Поделиться».
    if (isAppleMobile() && typeof navigator.share === 'function' && typeof File === 'function') {
      const file = new File([text], name, { type: mimeType });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          return 'saved';
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
        }
      }
    }
    const url = URL.createObjectURL(new Blob([text], { type: `${mimeType};charset=utf-8` }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Ссылку освобождаем позже: некоторые браузеры читают файл не сразу.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return 'saved';
  },

  async fetchText(url) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(url, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: abort.signal });
      if (response.ok) return decodeText(new Uint8Array(await response.arrayBuffer()));
    } catch {
      // Браузер не сообщает, запретил ли сайт чтение (CORS) или нет сети; явный офлайн он знает.
      throw new LinkBlockedError(typeof navigator !== 'undefined' && navigator.onLine === false);
    } finally {
      clearTimeout(timer);
    }
    throw new UserError(`Ссылка не открылась (ошибка ${response.status}). Проверьте, что она скопирована целиком и не отозвана.`);
  },

  async openLink(url) {
    // С noopener браузер всегда возвращает null, поэтому запасного перехода здесь нет.
    window.open(url, '_blank', 'noopener,noreferrer');
  },
};

export const clipboard: ClipboardGateway = {
  async read() {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
      throw new UserError('Браузер не разрешает чтение буфера обмена. Вставьте текст вручную в поля ниже.');
    }
    try {
      return await navigator.clipboard.readText();
    } catch {
      throw new UserError('Нет доступа к буферу обмена. Разрешите доступ в настройках браузера или вставьте текст вручную.');
    }
  },

  async write(text) {
    await copyTextFallback(text);
  },
};

export const system: SystemGateway = {
  platform: 'ios',
  async hasExactAlarms() {
    return true;
  },
  async requestExactAlarms() {
    return true;
  },
  async openAppSettings() {
    window.alert('Чтобы изменить разрешения, откройте настройки сайта в адресной строке браузера.');
  },
};
