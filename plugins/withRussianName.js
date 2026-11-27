/**
 * Имя проекта остаётся латинским (его используют Xcode и Gradle),
 * а пользователь видит русское название под значком и в меню «Поделиться».
 */
const fs = require('fs');
const path = require('path');
const { withFinalizedMod, withStringsXml, withInfoPlist } = require('expo/config-plugins');

const APP_NAME = 'AK Studio';
/** Должно совпадать с iosShareExtensionName в app.json. */
const SHARE_FOLDER = 'ZapisiShare';
/** Имя файла задаёт expo-share-intent, оно не зависит от названия папки. */
const SHARE_PLIST = 'ShareExtension-Info.plist';

/** Меняет название расширения «Поделиться» в уже созданных файлах iOS-проекта. */
function renameShareExtension(platformProjectRoot) {
  const plist = path.join(platformProjectRoot, SHARE_FOLDER, SHARE_PLIST);
  if (!fs.existsSync(plist)) {
    throw new Error(`withRussianName: не найден файл расширения «Поделиться»: ${plist}`);
  }
  const source = fs.readFileSync(plist, 'utf8');
  const result = source.replace(
    /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/,
    `$1${APP_NAME}$2`,
  );
  if (!result.includes(`<string>${APP_NAME}</string>`)) {
    throw new Error('withRussianName: в Info.plist расширения нет CFBundleDisplayName');
  }
  fs.writeFileSync(plist, result, 'utf8');
}

module.exports = function withRussianName(config) {
  config = withStringsXml(config, (mod) => {
    const strings = mod.modResults.resources.string ?? [];
    mod.modResults.resources.string = [
      ...strings.filter((s) => s.$.name !== 'app_name'),
      { $: { name: 'app_name' }, _: APP_NAME },
    ];
    return mod;
  });
  config = withInfoPlist(config, (mod) => {
    mod.modResults.CFBundleDisplayName = APP_NAME;
    return mod;
  });
  // Выполняется после того, как expo-share-intent создаст файлы расширения.
  return withFinalizedMod(config, [
    'ios',
    (mod) => {
      renameShareExtension(mod.modRequest.platformProjectRoot);
      return mod;
    },
  ]);
};

module.exports.renameShareExtension = renameShareExtension;
