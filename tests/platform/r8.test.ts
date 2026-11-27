/**
 * @jest-environment node
 */
/** Релизная сборка Android: правила R8 против падения при запуске и проверка отчётов сборки. */
declare function require(name: string): any;
declare const __dirname: string;

const fs = require('fs');
const path = require('path');
const app = require('../../app.json').expo;
const { applyR8Rules } = require('../../plugins/withReleaseR8Rules');
const { removedByR8, reflectiveClasses } = require('../../scripts/check-r8');
const { problemsIn } = require('../../scripts/check-ios-config');

const rules: string = fs.readFileSync(path.join(__dirname, '../../scripts/r8-keep.pro'), 'utf8');

describe('правила R8', () => {
  it('подключены плагином', () => {
    expect(app.plugins).toContain('./plugins/withReleaseR8Rules');
  });

  it('сохраняют конструктор базы WorkManager и классы, создаваемые по имени', () => {
    expect(rules).toContain('-keep class * extends androidx.room.RoomDatabase { <init>(); }');
    for (const name of ['ListenableWorker', 'InputMerger', 'androidx.startup.Initializer', 'TaskConsumerInterface']) {
      expect(rules).toContain(name);
    }
  });

  it('добавляются в proguard-rules.pro один раз, не стирая прежние', () => {
    const once: string = applyR8Rules('-keep class a.B\n', rules);
    expect(once.startsWith('-keep class a.B')).toBe(true);
    expect(once).toContain('RoomDatabase');
    expect(applyR8Rules(once, rules)).toBe(once);
  });

  it('проверка сборки замечает удалённый конструктор', () => {
    const usage = 'androidx.work.impl.WorkDatabase_Impl:\n    public void <init>()\n    public void clearAllTables()\n';
    expect(removedByR8(usage).noConstructor.has('androidx.work.impl.WorkDatabase_Impl')).toBe(true);
    const manifest = '<meta-data\n android:name="androidx.work.WorkManagerInitializer"\n android:value="androidx.startup" />';
    expect(reflectiveClasses(manifest).has('androidx.work.WorkManagerInitializer')).toBe(true);
  });
});

describe('настройки iOS', () => {
  it('без фонового идентификатора сборка не проходит проверку', () => {
    const problems: string[] = problemsIn({ 'expo-background-task': '1' }, { UIBackgroundModes: ['processing'] }, {}, true);
    expect(problems.join()).toContain('BGTaskSchedulerPermittedIdentifiers');
  });
});
