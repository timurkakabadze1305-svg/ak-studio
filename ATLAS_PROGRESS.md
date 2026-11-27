# Ход работ

## Сделано
- План (`PLAN.md`), каркас Expo SDK 58 + TypeScript.
- `src/domain`, `src/data`, `src/services`, `src/platform`, `src/ui` — все экраны из ТЗ.
- Config-плагины, значки, `app.json`.
- Тесты: 154 (domain, services на настоящем SQLite, platform, ui) — проходят; `tsc` без ошибок.
- `expo export` для Android и iOS и `expo prebuild` (Android) — проходят.
- Ревью: исправлены задержанные уведомления, скрытый календарь, «Поделиться» поверх изменения клиента,
  особые знаки в имени файла контакта.
- README, `docs/INSTALL.md`, `docs/TEMPLATE.md`, `docs/CHECKLIST.md`, workflow GitHub Actions.

## 27.11.2026 — перенос ~300 клиентов (импорт и резервная копия)

### Шаг 1. Разбор проекта и замер «до» — готово
- Исходное состояние: `tsc` без ошибок, 159/159 тестов. Копия прежнего архива: `../zapisi-pwa.before-import.zip`.
- Наборы в `eval/` (составлены вручную, номера вымышленные; `*.holdout.json` — до написания разбора).
- «До» (прежний `extractContact` построчно): списки dev F1 60.7%, holdout F1 68.5%;
  события dev F1 50.7% (имя 38.9%, услуга 0%), holdout F1 47.4% (имя 31.8%, услуга 0%).

### Шаг 2. Разбор и сервисы — готово
- Новые: `src/domain/{words,personName,listParser,eventClassifier,ics,clientMatch,decode}.ts`,
  `src/services/{importer,backup}.ts`.
- Изменены: `domain/{phone,metadata,types,defaults,reconcile}.ts`, `data/{driver,store}.ts`,
  `services/{app,ports,errors,sync}.ts`.

### Шаг 3. Платформа и интерфейс — готово
- `platform/{calendar.web,sqlite.web,device.web,device,bootstrap}.ts`.
- `ui/import/{CalendarImport,ListImport,BackupPanel,TransferCard}.tsx`, `ui/screens/ImportScreen.tsx`;
  изменены `AppRoot.tsx`, `navigation.ts`, экраны Onboarding, Settings, Clients; `App.web.tsx` (ошибка типа).

### Шаг 4. Проверки, сборка, архив — готово
- `tsc` без ошибок (теперь проверяется и `App.web.tsx`), 221/221 тестов, `build:pwa` без ошибок,
  `smoke:pwa` в Chrome без окна — все шаги, `zip:pwa` → `../zapisi-pwa.zip` (23 файла, 663 435 байт).
- Первые замеры без подстройки: fresh списки F1 89.7%, события точность 94.1% / полнота 100%;
  stress события полнота 65%. После исправлений — см. `npm run eval`.
- Новые команды: `eval`, `smoke:pwa`, `zip:pwa`.
- Отчёт: `../ATLAS_REPORT.md`.

### Осталось по переносу
- Проверить на настоящей ссылке и настоящем списке владельца; ошибки добавлять в `eval/*.dev.json`.
- Проверить PWA и выбор файлов на iPhone / Android. JS-бандл Android/iOS (`npm run bundle`) после изменений собирается.
- На GitHub Pages не выкладывалось (по указанию владельца).

## 27.11.2026 (вечер) — спорные случаи импорта и подсказки при закрытой ссылке

### Шаг А. Замер «до» — готово
- Настоящие примеры владелец не прислал (в задаче остались заглушки «[вставь сюда…]»), в проекте их нет.
- Исходное: `tsc` чисто, 221/221. Копии: `../_backup_before_edge/`, `../zapisi-pwa.before-edge.zip`.
- Новые наборы (составлены до правок): `eval/{lists,events}.{edge,edge-holdout}.json`, тест `tests/eval/edge.test.ts`.
- «До»: списки F1 edge 65.8% / holdout 79.1%; события edge точность 75.0% / полнота 75.0%, имя 66.7%,
  телефон 50.0%, услуга 42.1%, спорные 1/8; holdout 66.7% / 71.4%, имя 57.1%, телефон 66.7%, услуга 9.1%, спорные 0/5.

### Шаг Б. Разбор (phone → personName/words → listParser → eventClassifier → ics) — готово
- Изменены `domain/{phone,personName,words,listParser,eventClassifier,ics}.ts`, `services/{importer,errors}.ts`.
- Первый прогон `edge-fresh`: списки F1 94.4% (старый код 86.5%), события 100%/100% (старый 76.5%/92.9%).

### Шаг В. Интерфейс при ошибке ссылки — готово
- `ui/import/{CalendarImport,ListImport}.tsx`, `ui/screens/ImportScreen.tsx`, `platform/{device,device.web}.ts`.

### Шаг Г. Проверки и архив — готово
- `typecheck` чисто, 292/292, `build:pwa`, `smoke:pwa` — все шаги, `bundle` (Android, iOS) собирается,
  `../zapisi-pwa.zip` обновлён (23 файла, 668 937 байт). README, CHECKLIST, `../ATLAS_REPORT.md` обновлены.
- На GitHub Pages не выкладывалось (по указанию владельца).

### Осталось
- Получить от владельца настоящие 5–15 строк списка и 3–5 событий, добавить в `eval/*.json`, исправить промахи.
- Проверить на iPhone / Android и на настоящей ссылке календаря.
- Известные слабые места перечислены в `../ATLAS_REPORT.md`.

## 27.11.2026 (вечер, доработка AK Studio) — брендинг, валюты, футеры, напоминания и очистка записей
- **Брендинг «AK Studio» / «AK»**: обновлены `app.json`, `plugins/withRussianName.js`, `scripts/prepare-pwa.js`, `scripts/make-icons.js` (монограмма «AK»), `assets/icon.png`, `assets/adaptive-icon.png`, экран онбординга, раздел «О приложении» в настройках (разработчик: Тимур Какабадзе, телефон: +995593169580).
- **Уведомления без звука**: `silent: true` в `platform/notifications.web.ts` и `shouldPlaySound: false` / `sound: null` / `sound: false` в `platform/notifications.ts`.
- **Валюты RUB (₽), GEL (₾), USD ($), UAH (₴)**: новый модуль `src/domain/currency.ts`, миграция БД №2 (`src/data/migrations.ts`), поддержка в `Store`, `BackupService`, `MessageService`, настройках по умолчанию, услугах и записях.
- **Закреплённые кнопки сохранения**: обновлён `Screen` (`src/ui/components.tsx`) с учётом `safe-area` и экранной клавиатуры (`visualViewport` в PWA), кнопка сохранения клиента (`AddClientScreen`) и услуги (`ServiceEditScreen`) перенесена в закреплённый футер (наряду с `AppointmentEditScreen`).
- **Напоминания**: выбор канала (`SMS`, `Telegram`, `WhatsApp`) по умолчанию и на уровне записи, выбор нескольких напоминаний на запись (`За 2 суток`, `За сутки`, `За 3 часа`, `За 2 часа`, `За 1 час`), быстрые пресеты в настройках, беззвучные in-app подсказки «Пора напомнить клиентам» на `CalendarScreen` и честная подсказка про ограничения браузера/PWA.
- **Удаление и очистка записей**: полное удаление отдельной записи (`AppointmentService.remove`, кнопка «Удалить запись (неявка)»), очистка прошедших записей (`clearPast`) и очистка записей за выбранный день (`clearDay`, без графика выходных).
- **Проверки**: `npm run icons`, `npm run typecheck` (чисто), `npm test` (301/301), `npm run build:pwa` (добавлен `.nojekyll` для `_expo/`), `npm run zip:pwa` (`../zapisi-pwa.zip` — 24 файла, 675 520 байт), `npm run smoke:pwa` (все 11 шагов, 0 ошибок в консоли).
- **Публикация на GitHub Pages**: инициализирован git в `source/`, создан публичный репозиторий `timurkakabadze1305-svg/ak-studio` (`main` + `gh-pages`), включён GitHub Pages (`https://timurkakabadze1305-svg.github.io/ak-studio/`, HTTPS, статус `built`, HTTP 200 на все ключевые ресурсы PWA).

## Осталось (нельзя выполнить на этом компьютере без действий владельца)
- Собрать APK/AAB (нужны JDK 17 + Android SDK либо запуск GitHub Actions).
- Собрать IPA (Mac или GitHub Actions); нативный iOS-проект на Windows не генерируется и не проверялся.
- Приёмка на живых телефонах по `docs/CHECKLIST.md`.
