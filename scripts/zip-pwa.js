/**
 * Упаковывает dist-pwa в ../zapisi-pwa.zip (файлы лежат в корне архива, пути через «/»)
 * и перечитывает архив: каждый файл должен совпасть со сборкой байт в байт.
 *
 *   npm run build:pwa && npm run zip:pwa
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist-pwa');
const TARGET = path.join(ROOT, '..', 'zapisi-pwa.zip');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function dosTime(date) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    day: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function pack(files) {
  const { time, day } = dosTime(new Date());
  const body = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const stored = packed.length >= data.length;
    const content = stored ? data : packed;
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // версия
    common.writeUInt16LE(0x0800, 2); // имена в UTF-8
    common.writeUInt16LE(stored ? 0 : 8, 4);
    common.writeUInt16LE(time, 6);
    common.writeUInt16LE(day, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(content.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(nameBytes.length, 22);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, nameBytes, content]);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    common.copy(record, 6);
    record.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([record, nameBytes]));
    body.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, directory, end]);
}

function unpack(zip) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error('Не найден конец архива');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const result = new Map();
  for (let i = 0; i < count; i += 1) {
    const method = zip.readUInt16LE(at + 10);
    const crc = zip.readUInt32LE(at + 16);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const skip = zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + size);
    const data = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    if (crc32(data) !== crc) throw new Error(`Контрольная сумма не совпала: ${name}`);
    result.set(name, data);
    at += 46 + nameLength + skip;
  }
  return result;
}

function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('Сначала выполните npm run build:pwa');
  const files = walk(DIST)
    .map((full) => ({ name: path.relative(DIST, full).split(path.sep).join('/'), data: fs.readFileSync(full) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const required of ['index.html', 'sw.js', 'manifest.json', 'sql-wasm.wasm']) {
    if (!files.some((f) => f.name === required)) throw new Error(`В сборке нет ${required}`);
  }
  fs.writeFileSync(TARGET, pack(files));
  const back = unpack(fs.readFileSync(TARGET));
  if (back.size !== files.length || !files.every((f) => back.get(f.name)?.equals(f.data))) {
    throw new Error('Архив не совпадает со сборкой');
  }
  console.log(`Архив готов и проверен: ${TARGET} (${files.length} файлов, ${fs.statSync(TARGET).size} байт)`);
}

main();
