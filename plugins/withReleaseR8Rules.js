/**
 * Правила R8 для релизной сборки Android: без них сжатие удаляет конструкторы классов, которые создаются по имени
 * (база WorkManager и другие), и приложение падает при запуске. Сами правила — в scripts/r8-keep.pro.
 */
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const MARKER = 'atlas-r8-keep';
const RULES = path.join(__dirname, '..', 'scripts', 'r8-keep.pro');

function applyR8Rules(contents, rules) {
  if (contents.includes(MARKER)) return contents;
  if (!rules.includes(MARKER)) throw new Error('withReleaseR8Rules: в scripts/r8-keep.pro нет метки atlas-r8-keep');
  return `${contents.replace(/\s*$/, '')}\n\n${rules.trim()}\n`;
}

module.exports = function withReleaseR8Rules(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const target = path.join(mod.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const result = applyR8Rules(fs.readFileSync(target, 'utf8'), fs.readFileSync(RULES, 'utf8'));
      fs.writeFileSync(target, result);
      return mod;
    },
  ]);
};

module.exports.applyR8Rules = applyR8Rules;
