/**
 * Подпись release-сборки Android вашим ключом (нужна для Google Play).
 * Пароли берутся только из переменных окружения во время сборки и в проект не записываются.
 * Если переменных нет, остаётся отладочная подпись: такой APK устанавливается напрямую.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// zapisi-release-signing';

const SIGNING_BLOCK = `
        release {
            ${MARKER}
            if (System.getenv("ZAPISI_KEYSTORE_FILE")) {
                storeFile file(System.getenv("ZAPISI_KEYSTORE_FILE"))
                storePassword System.getenv("ZAPISI_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ZAPISI_KEY_ALIAS")
                keyPassword System.getenv("ZAPISI_KEY_PASSWORD")
            }
        }`;

const SELECTOR = 'signingConfig System.getenv("ZAPISI_KEYSTORE_FILE") ? signingConfigs.release : signingConfigs.debug';

function applySigning(gradle) {
  if (gradle.includes(MARKER)) return gradle;
  const withConfig = gradle.replace(/signingConfigs\s*\{/, (match) => `${match}${SIGNING_BLOCK}`);
  // Меняем подпись только внутри buildTypes.release, отладочную сборку не трогаем.
  const result = withConfig.replace(
    /(buildTypes\s*\{[\s\S]*?\brelease\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
    `$1${SELECTOR}`,
  );
  if (withConfig === gradle || result === withConfig) {
    throw new Error('withReleaseSigning: не найден ожидаемый блок подписи в android/app/build.gradle');
  }
  return result;
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = applySigning(mod.modResults.contents);
    return mod;
  });
};

module.exports.applySigning = applySigning;
