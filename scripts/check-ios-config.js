/**
 * Настройки iOS, без которых приложение падает или фоновые задачи не работают.
 *   node scripts/check-ios-config.js project                 — по app.json и плагинам (работает и на Windows)
 *   node scripts/check-ios-config.js plist <Info.json>       — по Info.plist собранного приложения
 * Последняя строка: «iOS: ok …» или «iOS: failed …» (код возврата 1). Это проверка настроек, а не запуск на телефоне.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BG_ID = 'com.expo.modules.backgroundtask.processing';

function problemsIn(dependencies, plist, entitlements, pushDisabled) {
  const problems = [];
  const has = (name) => Object.prototype.hasOwnProperty.call(dependencies, name);
  const list = (key) => (Array.isArray(plist[key]) ? plist[key] : []);
  const text = (key) => {
    if (typeof plist[key] !== 'string' || !plist[key].trim()) problems.push(`нет описания доступа ${key}`);
  };
  if (has('expo-background-task')) {
    if (!list('UIBackgroundModes').includes('processing')) problems.push('в UIBackgroundModes нет processing');
    if (!list('BGTaskSchedulerPermittedIdentifiers').includes(BG_ID)) {
      problems.push(`в BGTaskSchedulerPermittedIdentifiers нет ${BG_ID}`);
    }
  }
  if (has('expo-calendar')) ['NSCalendarsUsageDescription', 'NSCalendarsFullAccessUsageDescription'].forEach(text);
  if (has('expo-contacts')) text('NSContactsUsageDescription');
  if (pushDisabled && entitlements && entitlements['aps-environment']) {
    problems.push('есть aps-environment: бесплатный Apple ID не подпишет приложение');
  }
  return problems;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function main(mode, argument) {
  const root = path.resolve(__dirname, '..');
  const dependencies = readJson(path.join(root, 'package.json')).dependencies || {};
  let plist;
  let entitlements = null;
  let pushDisabled = false;
  if (mode === 'plist') {
    plist = readJson(path.resolve(argument));
  } else if (mode === 'project') {
    const cli = require.resolve('expo/bin/cli', { paths: [root] });
    const out = execFileSync(process.execPath, [cli, 'config', '--type', 'introspect', '--json'], {
      cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'],
    });
    const config = JSON.parse(out.slice(out.indexOf('{')));
    plist = (config.ios && config.ios.infoPlist) || {};
    entitlements = (config.ios && config.ios.entitlements) || {};
    pushDisabled = (config.plugins || []).some(
      (p) => Array.isArray(p) && p[0] === 'expo-notifications' && p[1] && p[1].enableRemoteNotifications === false,
    );
  } else {
    throw new Error('режим: project или plist <файл>');
  }
  return problemsIn(dependencies, plist, entitlements, pushDisabled);
}

if (require.main === module) {
  try {
    const problems = main(process.argv[2], process.argv[3]);
    console.log(problems.length ? `iOS: failed: ${problems.join('; ')}` : 'iOS: ok: фоновые задачи и описания доступа на месте');
    process.exit(problems.length ? 1 : 0);
  } catch (error) {
    console.log(`iOS: failed: проверить настройки не удалось — ${error.message}`);
    process.exit(1);
  }
}

module.exports = { problemsIn };
