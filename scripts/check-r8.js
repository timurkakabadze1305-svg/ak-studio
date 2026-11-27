/**
 * Проверка релизной сборки Android после R8: у классов, которые создаются по имени, остался конструктор.
 *   node scripts/check-r8.js [папка android]
 * Последняя строка вывода: «R8: ok …», «R8: not_applicable …» или «R8: failed …» (код возврата 1).
 * Это проверка отчётов сборки, а не запуск приложения.
 */
const fs = require('fs');
const path = require('path');

const WORK_DB = 'androidx.work.impl.WorkDatabase_Impl';

function newestManifest(folder) {
  if (!fs.existsSync(folder)) return null;
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'AndroidManifest.xml') found.push(full);
    }
  };
  walk(folder);
  return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || null;
}

// имена классов, которые приложение берёт из манифеста и создаёт отражением
function reflectiveClasses(manifest) {
  const names = new Set();
  for (const match of manifest.matchAll(/<meta-data\s+android:name="([^"]+)"\s+android:value="([^"]*)"/g)) {
    const [, name, value] = match;
    if (value === 'androidx.startup') names.add(name);
    for (const prefix of ['com.google.firebase.components:', 'backend:']) {
      if (name.startsWith(prefix)) names.add(name.slice(prefix.length));
    }
  }
  return names;
}

// usage.txt: «Класс» — удалён целиком; «Класс:» и строки с отступом — удалённые члены
function removedByR8(usage) {
  const whole = new Set();
  const noConstructor = new Set();
  let current = '';
  for (const line of usage.split(/\r?\n/)) {
    if (!line) continue;
    if (!/^\s/.test(line)) {
      current = line.endsWith(':') ? line.slice(0, -1) : '';
      if (!current) whole.add(line);
    } else if (current && /^(?:\d+:\d+:)?(?:public )?void <init>\(\)/.test(line.trim())) {
      noConstructor.add(current);
    }
  }
  return { whole, noConstructor };
}

function check(androidDir) {
  const mappingDir = path.join(androidDir, 'app', 'build', 'outputs', 'mapping', 'release');
  const mappingFile = path.join(mappingDir, 'mapping.txt');
  if (!fs.existsSync(mappingFile)) return { ok: true, text: 'not_applicable: отчётов R8 нет (сжатие выключено)' };
  const usageFile = path.join(mappingDir, 'usage.txt');
  const manifestFile = newestManifest(path.join(androidDir, 'app', 'build', 'intermediates', 'merged_manifests', 'release'));
  if (!fs.existsSync(usageFile) || !manifestFile) {
    return { ok: false, text: 'failed: нет usage.txt или объединённого манифеста — проверить сборку нечем' };
  }
  const { whole, noConstructor } = removedByR8(fs.readFileSync(usageFile, 'utf8'));
  const required = reflectiveClasses(fs.readFileSync(manifestFile, 'utf8'));
  const problems = [];
  const databases = new Map();
  for (const match of fs.readFileSync(mappingFile, 'utf8').matchAll(/^(\S+Database_Impl) -> (\S+):\r?$/gm)) {
    databases.set(match[1], match[2]);
  }
  if (required.has('androidx.work.WorkManagerInitializer') && !databases.has(WORK_DB)) {
    problems.push(`${WORK_DB}: класса нет в сборке`);
  }
  for (const [name, renamed] of databases) {
    if (name !== renamed) problems.push(`${name}: переименован в ${renamed}`);
    required.add(name);
  }
  for (const name of required) {
    if (whole.has(name)) problems.push(`${name}: класс удалён`);
    else if (noConstructor.has(name)) problems.push(`${name}: удалён конструктор <init>()`);
  }
  if (problems.length) {
    return { ok: false, text: `failed: приложение упадёт при запуске — ${problems.slice(0, 5).join('; ')}` };
  }
  const note = databases.has(WORK_DB) ? ', в том числе WorkDatabase_Impl' : '';
  return { ok: true, text: `ok: конструкторы сохранены (проверено классов: ${required.size}${note})` };
}

if (require.main === module) {
  const result = check(path.resolve(process.argv[2] || path.join(__dirname, '..', 'android')));
  console.log(`R8: ${result.text}`);
  process.exit(result.ok ? 0 : 1);
}

module.exports = { check, reflectiveClasses, removedByR8 };
