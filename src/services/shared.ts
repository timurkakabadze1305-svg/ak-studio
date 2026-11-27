/** Разбор того, что пришло через «Поделиться»: текст и/или файл контакта (.vcf). */
import { EMPTY_DRAFT, extractContact, isEmptyDraft, type ContactDraft } from '../domain/contactText';

export interface SharedPayload {
  text?: string | null;
  title?: string | null;
  files?: { path: string; fileName?: string | null; mimeType?: string | null }[] | null;
}

export function isContactFile(file: { fileName?: string | null; mimeType?: string | null; path: string }): boolean {
  return (
    /vcard|text\//i.test(file.mimeType ?? '') || /\.(vcf|vcard|txt)$/i.test(file.fileName || file.path)
  );
}

/**
 * Android передаёт путь к файлу без кодирования: «#», «?» и «%» в имени контакта
 * иначе читались бы как части адреса. iOS уже присылает закодированный адрес.
 */
export function toFileUri(path: string, platform: 'android' | 'ios'): string {
  if (platform !== 'android' || !path.startsWith('file://')) return path;
  return path.replace(/%/g, '%25').replace(/#/g, '%23').replace(/\?/g, '%3F');
}

export async function readSharedContact(
  payload: SharedPayload,
  readFile: (path: string) => Promise<string>,
  countryCode: string,
): Promise<ContactDraft> {
  for (const file of payload.files ?? []) {
    if (!isContactFile(file)) continue;
    const draft = extractContact(await readFile(file.path), countryCode);
    if (!isEmptyDraft(draft)) return draft;
  }
  const draft = payload.text ? extractContact(payload.text, countryCode) : { ...EMPTY_DRAFT, phones: [] };
  // Заголовок «Поделиться» часто содержит имя контакта.
  if (!draft.name && payload.title && !isEmptyDraft(draft)) {
    const fromTitle = extractContact(payload.title, countryCode).name;
    return { ...draft, name: fromTitle };
  }
  return draft;
}
