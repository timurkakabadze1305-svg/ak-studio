/**
 * Рисует значки приложения (календарь с отметкой) без внешних программ и библиотек.
 * Запуск: npm run icons
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 1024;
const BLUE = [75, 87, 181, 255];
const WHITE = [255, 255, 255, 255];
const SOFT = [214, 218, 245, 255];
const GREEN = [31, 122, 67, 255];
const CLEAR = [0, 0, 0, 0];

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const result = Buffer.alloc(body.length + 8);
  result.writeUInt32BE(data.length, 0);
  body.copy(result, 4);
  result.writeUInt32BE(crc32(body), body.length + 4);
  return result;
}

/** alpha=false даёт непрозрачный PNG: значок iOS не должен содержать прозрачность. */
function png(pixel, alpha) {
  const channels = alpha ? 4 : 3;
  const raw = Buffer.alloc((SIZE * channels + 1) * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    const row = y * (SIZE * channels + 1);
    for (let x = 0; x < SIZE; x += 1) {
      const color = pixel(x, y);
      for (let c = 0; c < channels; c += 1) raw[row + 1 + x * channels + c] = color[c];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8;
  header[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function inRoundRect(x, y, left, top, width, height, radius) {
  if (x < left || y < top || x >= left + width || y >= top + height) return false;
  const dx = Math.max(left + radius - x, 0, x - (left + width - radius));
  const dy = Math.max(top + radius - y, 0, y - (top + height - radius));
  return dx * dx + dy * dy <= radius * radius;
}

function distanceToSegment(x, y, x1, y1, x2, y2) {
  const length = (x2 - x1) ** 2 + (y2 - y1) ** 2;
  const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / length));
  return Math.hypot(x - (x1 + t * (x2 - x1)), y - (y1 + t * (y2 - y1)));
}

function drawing(x, y, background) {
  // Монограмма «AK» в координатах 1024x1024
  const stroke = Math.min(
    // Буква A
    distanceToSegment(x, y, 240, 700, 355, 324),
    distanceToSegment(x, y, 355, 324, 470, 700),
    distanceToSegment(x, y, 282, 578, 428, 578),
    // Буква K
    distanceToSegment(x, y, 565, 324, 565, 700),
    distanceToSegment(x, y, 565, 535, 770, 324),
    distanceToSegment(x, y, 632, 468, 780, 700),
  );
  if (stroke <= 34) return WHITE;
  if (distanceToSegment(x, y, 240, 774, 780, 774) <= 12) return SOFT;
  return background;
}

const assets = path.join(__dirname, '..', 'assets');
fs.mkdirSync(assets, { recursive: true });
fs.writeFileSync(path.join(assets, 'icon.png'), png((x, y) => drawing(x, y, BLUE), false));
fs.writeFileSync(path.join(assets, 'adaptive-icon.png'), png((x, y) => drawing(x, y, CLEAR), true));
console.log('Значки созданы: assets/icon.png, assets/adaptive-icon.png');
