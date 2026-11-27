/**
 * @jest-environment node
 */
/** Проверка настроек нативной части без Mac и Android SDK: app.json и config-плагины. */
declare function require(name: string): any;
declare const __dirname: string;

const fs = require('fs');
const os = require('os');
const path = require('path');
const app = require('../../app.json').expo;
const { applySigning } = require('../../plugins/withReleaseSigning');
const { renameShareExtension } = require('../../plugins/withRussianName');
const shareFiles = require('../../node_modules/expo-share-intent/plugin/build/ios/writeIosShareExtensionFiles');

const options = (name: string) => {
  const entry = app.plugins.find((p: unknown) => Array.isArray(p) && p[0] === name);
  return entry[1];
};

describe('app.json', () => {
  it('Android 10+ и iOS 17+', () => {
    expect(options('expo-build-properties')).toEqual({
      android: { minSdkVersion: 29 },
      ios: { deploymentTarget: '17.0' },
    });
  });

  it('нужные разрешения Android, без записи контактов', () => {
    for (const name of ['READ_CALENDAR', 'WRITE_CALENDAR', 'READ_CONTACTS', 'POST_NOTIFICATIONS', 'SCHEDULE_EXACT_ALARM']) {
      expect(app.android.permissions).toContain(`android.permission.${name}`);
    }
    expect(app.android.blockedPermissions).toContain('android.permission.WRITE_CONTACTS');
  });

  it('без push-entitlement: иначе бесплатный Apple ID не подпишет приложение', () => {
    expect(options('expo-notifications')).toEqual({ enableRemoteNotifications: false });
  });

  it('брендинг PWA: AK Studio / AK', () => {
    expect(app.web.name).toBe('AK Studio');
    expect(app.web.shortName).toBe('AK');
  });
});

describe('расширение «Поделиться» для iOS', () => {
  let root = '';

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'zapisi-ios-'));
    await shareFiles.writeShareExtensionFiles(
      root,
      app.scheme,
      app.ios.bundleIdentifier,
      options('expo-share-intent'),
      app.name,
    );
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('принимает контакты, текст и ссылки и называется AK Studio', () => {
    renameShareExtension(root);
    const plist = fs.readFileSync(path.join(root, 'ZapisiShare', 'ShareExtension-Info.plist'), 'utf8');
    expect(plist).toContain('<string>AK Studio</string>');
    for (const type of ['public.vcard', 'public.plain-text', 'public.url']) expect(plist).toContain(type);
  });

  it('сообщает об ошибке, если файла расширения нет', () => {
    expect(() => renameShareExtension(path.join(root, 'нет'))).toThrow('не найден');
  });
});

describe('подпись release-сборки', () => {
  const gradle = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
        }
    }
}`;

  it('берёт ключ из переменных окружения только для release и применяется один раз', () => {
    const result: string = applySigning(gradle);
    expect(result).toContain('storePassword System.getenv("ZAPISI_KEYSTORE_PASSWORD")');
    expect(result).toMatch(/debug \{\s+signingConfig signingConfigs\.debug\s+\}/);
    expect(result).toContain('System.getenv("ZAPISI_KEYSTORE_FILE") ? signingConfigs.release : signingConfigs.debug');
    expect(applySigning(result)).toBe(result);
  });

  it('останавливает сборку, если шаблон изменился', () => {
    expect(() => applySigning('android {}')).toThrow('не найден');
  });
});
