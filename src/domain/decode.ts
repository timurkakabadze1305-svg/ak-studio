/** Текст выбранного файла в правильной кодировке: UTF-8, UTF-16 или Windows-1251 (CSV из Excel). */

/** Буквы Windows-1251 с кодами 0x80–0xBF; 0xC0–0xFF — это подряд «А»…«я». */
const HIGH =
  'ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—\u0098™љ›њќћџ ЎўЈ¤Ґ¦§Ё©Є«¬­®Ї°±Ііґµ¶·ё№є»јЅѕї';

function utf8(bytes: Uint8Array): string | null {
  let result = '';
  let chunk: number[] = [];
  for (let i = 0; i < bytes.length; ) {
    const first = bytes[i]!;
    const size = first < 0x80 ? 1 : first >= 0xc2 && first < 0xe0 ? 2 : first >= 0xe0 && first < 0xf0 ? 3 : first >= 0xf0 && first < 0xf5 ? 4 : 0;
    if (!size || i + size > bytes.length) return null;
    let code = size === 1 ? first : first & (0xff >> (size + 1));
    for (let k = 1; k < size; k += 1) {
      const next = bytes[i + k]!;
      if ((next & 0xc0) !== 0x80) return null;
      code = (code << 6) | (next & 0x3f);
    }
    chunk.push(code);
    if (chunk.length > 4096) {
      result += String.fromCodePoint(...chunk);
      chunk = [];
    }
    i += size;
  }
  return result + String.fromCodePoint(...chunk);
}

export function decodeText(bytes: Uint8Array): string {
  const bom16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'be' : null;
  if (bom16) {
    let result = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      result += String.fromCharCode(bom16 === 'le' ? bytes[i]! | (bytes[i + 1]! << 8) : (bytes[i]! << 8) | bytes[i + 1]!);
    }
    return result;
  }
  const unicode = utf8(bytes);
  if (unicode !== null) return unicode.replace(/^﻿/, '');
  let result = '';
  for (const byte of bytes) {
    result += byte < 0x80 ? String.fromCharCode(byte) : byte >= 0xc0 ? String.fromCharCode(0x410 + byte - 0xc0) : HIGH[byte - 0x80]!;
  }
  return result;
}
