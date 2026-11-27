/** Короткий идентификатор [a-z0-9] — безопасен для служебной метки в описании события. */
export function newId(): string {
  const random = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  return `${Date.now().toString(36)}${random}`;
}

/** Быстрый устойчивый хеш строки (FNV-1a) для отпечатков и подписей. */
export function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}
