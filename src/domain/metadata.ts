/**
 * Служебная метка в описании события: «[zapis client=… service=… id=…]».
 * Разбор терпим к правкам в Google Календаре, который может превращать описание в HTML.
 */

export interface EventMetadata {
  clientId: string;
  serviceId: string;
  /** ID записи в приложении; нужен, чтобы восстановить связь после смены ID события. */
  uid: string;
  /**
   * Только у импортированных записей: начало визита в исходном календаре.
   * Пропадает после ручного изменения записи — тогда повторный импорт её не трогает.
   */
  src?: string;
}

const TAG = /\[zapis\b([^\]]*)\]/i;
const TAG_ALL = /[ \t]*\[zapis\b[^\]]*\]/gi;

function toPlainText(notes: string): string {
  return notes
    .replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&#91;|&lbrack;|&lsqb;/gi, '[')
    .replace(/&#93;|&rbrack;|&rsqb;/gi, ']')
    .replace(/&#61;|&equals;/gi, '=')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/ /g, ' ');
}

export function parseMetadata(notes: string | null | undefined): EventMetadata | null {
  if (!notes) return null;
  const match = TAG.exec(toPlainText(notes));
  if (!match) return null;
  const values: Record<string, string> = {};
  for (const pair of match[1]!.matchAll(/(\w+)\s*=\s*([A-Za-z0-9_-]+)/g)) {
    values[pair[1]!.toLowerCase()] = pair[2]!;
  }
  if (!values.client) return null;
  return {
    clientId: values.client,
    serviceId: values.service ?? '',
    uid: values.id ?? '',
    ...(values.src ? { src: values.src } : {}),
  };
}

export function formatMetadata(meta: EventMetadata): string {
  const src = meta.src ? ` src=${meta.src}` : '';
  return `[zapis client=${meta.clientId} service=${meta.serviceId} id=${meta.uid}${src}]`;
}

/** Описание события без служебной метки (то, что написал сам мастер). */
export function stripMetadata(notes: string | null | undefined): string {
  if (!notes) return '';
  const source = TAG.test(notes) ? notes : TAG.test(toPlainText(notes)) ? toPlainText(notes) : notes;
  return source.replace(TAG_ALL, '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Заменяет метку, сохраняя пользовательский текст описания. */
export function withMetadata(notes: string | null | undefined, meta: EventMetadata): string {
  const user = stripMetadata(notes);
  return user ? `${user}\n\n${formatMetadata(meta)}` : formatMetadata(meta);
}
