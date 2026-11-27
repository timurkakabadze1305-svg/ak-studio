/** Username Telegram хранится отдельным полем, без «@». */

const USERNAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

/** Служебные пути t.me, которые не являются именами пользователей. */
const RESERVED = new Set([
  'share', 'joinchat', 'addstickers', 'addemoji', 'addlist', 'addtheme', 'proxy', 'socks',
  'iv', 'login', 'contact', 'confirmphone', 'setlanguage', 'invoice', 'boost', 'giftcode',
]);

export function normalizeUsername(raw: string): string | null {
  let text = raw.trim();
  text = text
    .replace(/^tg:\/\/resolve\?domain=/i, '')
    .replace(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\//i, '')
    .replace(/^@/, '')
    .split(/[/?#&]/)[0]!;
  if (!USERNAME.test(text) || RESERVED.has(text.toLowerCase())) return null;
  return text;
}

const LINK = /(?:tg:\/\/resolve\?domain=|(?<![\p{L}\d.])(?:t\.me|telegram\.me|telegram\.dog)\/)([A-Za-z0-9_]+)/giu;
/** «@name», но не часть e-mail. */
const MENTION = /(?<![\p{L}\d_.@-])@([A-Za-z][A-Za-z0-9_]{3,31})(?![\p{L}\d_]|\.[A-Za-z])/gu;

export function findUsernames(text: string): string[] {
  const found: string[] = [];
  for (const pattern of [LINK, MENTION]) {
    for (const match of text.matchAll(pattern)) {
      const name = normalizeUsername(match[1]!);
      if (name && !found.some((f) => f.toLowerCase() === name.toLowerCase())) found.push(name);
    }
  }
  return found;
}
