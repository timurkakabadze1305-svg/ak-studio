/** Перенос данных, календарь, напоминания, тихие часы, шаблон, каналы и разрешения. */
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useEffect, useRef, useState } from 'react';

import { CHANNELS } from '../../domain/channels';
import { CURRENCIES } from '../../domain/currency';
import { DEFAULT_TEMPLATE, REMINDER_CHANNELS } from '../../domain/defaults';
import { newId } from '../../domain/id';
import { findUnknownPlaceholders, PLACEHOLDERS, renderTemplate } from '../../domain/template';
import type { Settings } from '../../domain/types';
import { playIcqSound } from '../../services/icqSound';
import { buildSettings, newRuleForm, OFFSET_UNITS, toRuleForm, type RuleForm } from '../../services/settingsForm';
import { CalendarPicker } from '../CalendarPicker';
import {
  Badge, Banner, Body, Button, Card, Chip, Chips, Field, Hint, Row, Screen, SectionTitle, Segmented, ToggleRow,
} from '../components';
import { useAction, useApp, useScreenData } from '../context';
import { confirm } from '../dialogs';
import { BackupPanel } from '../import/BackupPanel';
import { TransferCard } from '../import/TransferCard';
import type { RootStackParamList } from '../navigation';

/** Поля этой формы: календарь и служебные отметки сохраняются мимо неё. */
function formFields({ calendarId: _c, importMemory: _m, lastBackupAt: _b, onboardingDone: _o, ...fields }: Settings) {
  return JSON.stringify(fields);
}

export function SettingsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { services, settings, saveSettings } = useApp();
  const { busy, run } = useAction();
  const [draft, setDraft] = useState<Settings>(settings);
  const [rules, setRules] = useState<RuleForm[]>(() => settings.reminderRules.map(toRuleForm));
  const [saved, setSaved] = useState(false);
  const [updateCheckMsg, setUpdateCheckMsg] = useState<string | null>(null);

  // Настройки могли измениться не здесь (восстановление из копии) — форма перечитывает их.
  const stored = formFields(settings);
  const known = useRef(stored);
  useEffect(() => {
    if (known.current === stored) return;
    known.current = stored;
    setDraft(settings);
    setRules(settings.reminderRules.map(toRuleForm));
  }, [stored]);

  const { data, reload } = useScreenData(async () => {
    const calendar = await services.calendar.getPermission();
    return {
      calendar,
      calendars: calendar === 'granted' ? await services.calendar.listCalendars() : [],
      notifications: await services.notifications.getPermission(),
      exactAlarms: await services.system.hasExactAlarms(),
    };
  }, []);

  const checkForUpdatesNow = async () => {
    setUpdateCheckMsg("\u041f\u0440\u043e\u0432\u0435\u0440\u044f\u0435\u043c \u043e\u0431\u043d\u043e\u0432\u043b\u0435\u043d\u0438\u044f...");
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      setUpdateCheckMsg("\u041e\u0431\u043d\u043e\u0432\u043b\u044f\u0435\u043c \u0441\u0442\u0440\u0430\u043d\u0438\u0446\u0443...");
      if (typeof window !== 'undefined') window.location.reload();
      return;
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        setUpdateCheckMsg("\u041e\u0431\u043d\u043e\u0432\u043b\u044f\u0435\u043c \u0441\u0442\u0440\u0430\u043d\u0438\u0446\u0443...");
        if (typeof window !== 'undefined') window.location.reload();
        return;
      }
      await reg.update();
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        setUpdateCheckMsg("\u041d\u0430\u0439\u0434\u0435\u043d\u0430 \u043d\u043e\u0432\u0430\u044f \u0432\u0435\u0440\u0441\u0438\u044f, \u043f\u0440\u0438\u043c\u0435\u043d\u044f\u0435\u043c...");
        return;
      }
      setUpdateCheckMsg("\u0423 \u0432\u0430\u0441 \u0443\u0441\u0442\u0430\u043d\u043e\u0432\u043b\u0435\u043d\u0430 \u043f\u043e\u0441\u043b\u0435\u0434\u043d\u044f\u044f \u0432\u0435\u0440\u0441\u0438\u044f.");
    } catch {
      setUpdateCheckMsg("\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u043f\u0440\u043e\u0432\u0435\u0440\u0438\u0442\u044c \u0441\u0435\u0442\u044c.");
    }
  };
  const change = (patch: Partial<Settings>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setSaved(false);
  };
  const changeRule = (id: string, patch: Partial<RuleForm>) => {
    setRules((list) => list.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setSaved(false);
  };
  const permission = (action: () => Promise<unknown>) =>
    run(async () => {
      await action();
      reload();
      await saveSettings(await services.store.getSettings());
    });

  const preview = renderTemplate(draft.template, {
    name: 'Анна',
    start: new Date(2026, 10, 28, 14, 30),
    service: 'Окрашивание',
    price: 2500,
    currency: draft.currency,
    preparation: 'не мойте голову за 2 часа',
  });
  const unknown = findUnknownPlaceholders(draft.template);

  return (
    <Screen testID="settings-screen">
      <TransferCard onOpen={(section) => navigation.navigate('Import', { section })} />
      <BackupPanel />

      <SectionTitle>Календарь записей</SectionTitle>
      {data?.calendar === 'granted' ? (
        <CalendarPicker
          calendars={data.calendars}
          selected={draft.calendarId}
          onSelect={(calendarId) =>
            run(async () => {
              // Календарь применяется сразу, остальные поля формы не затрагиваются.
              change({ calendarId });
              await saveSettings({ ...(await services.store.getSettings()), calendarId });
            })
          }
        />
      ) : (
        <Button title="Разрешить доступ к календарю" onPress={() => permission(() => services.calendar.requestPermission())} />
      )}

      <SectionTitle>Напоминания</SectionTitle>
      {rules.map((rule) => (
        <Card key={rule.id}>
          <ToggleRow label="Включено" value={rule.enabled} onChange={(enabled) => changeRule(rule.id, { enabled })} />
          <Field
            label="За сколько до визита"
            testID={`rule-${rule.id}`}
            value={rule.amount}
            keyboardType="number-pad"
            onChangeText={(amount) => changeRule(rule.id, { amount })}
          />
          <Segmented
            options={OFFSET_UNITS.map((u) => ({ id: u.id, title: u.title }))}
            value={rule.unit}
            onChange={(unit) => changeRule(rule.id, { unit })}
          />
          <Segmented
            options={[
              { id: 'master', title: 'Мне о визите' },
              { id: 'client', title: 'Напомнить клиенту' },
            ]}
            value={rule.kind}
            onChange={(kind) => changeRule(rule.id, { kind })}
          />
          <Button
            compact
            variant="danger"
            title="Удалить напоминание"
            onPress={() => {
              setRules((list) => list.filter((r) => r.id !== rule.id));
              setSaved(false);
            }}
          />
        </Card>
      ))}
      <Button
        variant="secondary"
        title="+ Напоминание"
        onPress={() => {
          setRules((list) => [...list, newRuleForm()]);
          setSaved(false);
        }}
      />
      <Chips>
        {[
          { label: '+ За 2 суток', amount: '2', unit: 'day' as const },
          { label: '+ За сутки', amount: '1', unit: 'day' as const },
          { label: '+ За 3 часа', amount: '3', unit: 'hour' as const },
        ].map((preset) => (
          <Chip
            key={preset.label}
            label={preset.label}
            onPress={() => {
              setRules((list) => [
                ...list,
                { id: newId(), amount: preset.amount, unit: preset.unit, kind: 'client', enabled: true },
              ]);
              setSaved(false);
            }}
          />
        ))}
      </Chips>
      <Hint>Уведомления приходят без звукового сигнала. В браузере/PWA они работают, пока приложение открыто.</Hint>

      <SectionTitle>Тихие часы</SectionTitle>
      <Card>
        <ToggleRow
          label="Не беспокоить"
          value={draft.quietHours.enabled}
          onChange={(enabled) => change({ quietHours: { ...draft.quietHours, enabled } })}
        />
        <Field label="С" testID="quiet-from" value={draft.quietHours.from} onChangeText={(from) => change({ quietHours: { ...draft.quietHours, from } })} />
        <Field label="До" testID="quiet-to" value={draft.quietHours.to} onChangeText={(to) => change({ quietHours: { ...draft.quietHours, to } })} />
        <Hint>
          Отложенные напоминания приходят после тихих часов. Если к этому времени визит уже начнётся, напоминание
          придёт перед тихими часами.
        </Hint>
      </Card>

      <SectionTitle>Шаблон сообщения</SectionTitle>
      <Field label="Текст" testID="template" value={draft.template} multiline onChangeText={(template) => change({ template })} />
      <Chips>
        {PLACEHOLDERS.map((p) => (
          <Chip key={p} label={p} onPress={() => change({ template: `${draft.template} ${p}` })} />
        ))}
      </Chips>
      {unknown.length ? <Banner tone="warning" text={`Неизвестные поля останутся как есть: ${unknown.join(', ')}`} /> : null}
      <Card>
        <Hint>Пример</Hint>
        <Body testID="template-preview">{preview}</Body>
      </Card>
      <Button compact variant="secondary" title="Вернуть стартовый шаблон" onPress={() => change({ template: DEFAULT_TEMPLATE })} />

      <SectionTitle>Каналы отправки</SectionTitle>
      <Card>
        <Body>Канал напоминаний по умолчанию</Body>
        <Chips>
          {REMINDER_CHANNELS.map((c) => (
            <Chip
              key={c.id}
              testID={`default-channel-${c.id}`}
              label={c.title}
              selected={draft.defaultChannel === c.id}
              onPress={() => change({ defaultChannel: c.id })}
            />
          ))}
        </Chips>
        {CHANNELS.map((c) => (
          <ToggleRow
            key={c.id}
            label={c.title}
            value={draft.channels[c.id]}
            onChange={(value) => change({ channels: { ...draft.channels, [c.id]: value } })}
          />
        ))}
        <Hint>
          Доступность мессенджеров меняется: проверьте каналы и выключите неработающие. В браузере/PWA автоматическая
          рассылка невозможна — приложение подготовит готовый текст, а отправку подтверждает мастер.
        </Hint>
      </Card>

      <SectionTitle>Прочее</SectionTitle>
      <Card>
        <Body>Валюта по умолчанию</Body>
        <Chips>
          {CURRENCIES.map((c) => (
            <Chip
              key={c.code}
              testID={`settings-currency-${c.code}`}
              label={c.title}
              selected={draft.currency === c.code}
              onPress={() => change({ currency: c.code })}
            />
          ))}
        </Chips>
        <Field label="Код страны по умолчанию" value={draft.countryCode} keyboardType="phone-pad" onChangeText={(countryCode) => change({ countryCode })} />
        <Field label="Начало рабочего дня" value={draft.workStart} onChangeText={(workStart) => change({ workStart })} />
        <Field label="Конец рабочего дня" value={draft.workEnd} onChangeText={(workEnd) => change({ workEnd })} />
        <Body>Шаг слотов</Body>
        <Chips>
          {[15, 30, 60].map((step) => (
            <Chip key={step} label={`${step} мин`} selected={draft.slotStepMin === step} onPress={() => change({ slotStepMin: step })} />
          ))}
        </Chips>
      </Card>

      <Button
        title="Сохранить настройки"
        testID="save-settings"
        disabled={busy}
        onPress={() =>
          run(async () => {
            const current = await services.store.getSettings();
            const next = buildSettings({
              rules,
              settings: {
                ...draft,
                calendarId: current.calendarId,
                importMemory: current.importMemory,
                lastBackupAt: current.lastBackupAt,
                onboardingDone: true,
              },
            });
            known.current = formFields(next);
            await saveSettings(next);
            setDraft(next);
            setRules(next.reminderRules.map(toRuleForm));
            setSaved(true);
          })
        }
      />
      {saved ? <Banner tone="success" text="Настройки сохранены, напоминания пересчитаны." /> : null}

      <SectionTitle>Разрешения</SectionTitle>
      <Card>
        <Row>
          <Body>Уведомления</Body>
          <Badge
            tone={data?.notifications === 'granted' ? 'success' : 'danger'}
            text={data?.notifications === 'granted' ? 'Разрешены' : 'Выключены'}
          />
        </Row>
        {data && data.notifications !== 'granted' ? (
          <Button compact title="Разрешить уведомления" onPress={() => permission(() => services.notifications.requestPermission())} />
        ) : null}
        {services.system.platform === 'android' ? (
          <>
            <Row>
              <Body>Точные будильники</Body>
              <Badge tone={data?.exactAlarms ? 'success' : 'warning'} text={data?.exactAlarms ? 'Разрешены' : 'Выключены'} />
            </Row>
            {data && !data.exactAlarms ? (
              <Button compact title="Разрешить точные будильники" onPress={() => permission(() => services.system.requestExactAlarms())} />
            ) : null}
          </>
        ) : null}
        <Button compact variant="secondary" title="Настройки приложения в телефоне" onPress={() => permission(() => services.system.openAppSettings())} />
      </Card>

      <SectionTitle>{"\u0417\u0432\u0443\u043a \u0438 \u043e\u0431\u043d\u043e\u0432\u043b\u0435\u043d\u0438\u044f"}</SectionTitle>
      <Card>
        <Button compact variant="secondary" testID="test-icq-sound" title={"\u041f\u0440\u043e\u0432\u0435\u0440\u0438\u0442\u044c \u0437\u0432\u0443\u043a (ICQ)"} onPress={() => playIcqSound()} />
        <Button compact variant="secondary" testID="check-updates-btn" title={"\u041f\u0440\u043e\u0432\u0435\u0440\u0438\u0442\u044c \u043e\u0431\u043d\u043e\u0432\u043b\u0435\u043d\u0438\u044f"} disabled={busy} onPress={() => run(async () => checkForUpdatesNow())} />
        {updateCheckMsg ? <Hint>{updateCheckMsg}</Hint> : null}
      </Card>

      <SectionTitle>О приложении</SectionTitle>
      <Card testID="about-card">
        <Body>AK Studio (AK) · версия 1.0.0</Body>
        <Body>Разработчик: Тимур Какабадзе</Body>
        <Body>Телефон: +995593169580</Body>
        <Body testID="about-gift-note">Этот проект сделан Тимуром в подарок любимой супруге Алёне — мастеру маникюра и педикюра (в будущем подологу), чтобы ей было удобнее вести записи. Приложением может свободно пользоваться любой желающий.</Body>
        <Row>
          <Button
            compact
            variant="secondary"
            title="Позвонить разработчику"
            onPress={() => run(() => services.messenger.call('+995593169580'))}
          />
        </Row>
      </Card>

      <SectionTitle>Обучение импорта</SectionTitle>
      <Card testID="import-memory-card">
        <Body>
          {`Запомнено: имён — ${settings.importMemory.personNames.length}, клиентов — ${settings.importMemory.includedTitles.length}, исключений — ${settings.importMemory.ignoredTitles.length}.`}
        </Body>
        <Hint>Решения из предпросмотра календаря сохраняются здесь и помогают точнее разбирать следующие импорты.</Hint>
        {settings.importMemory.personNames.length +
          settings.importMemory.includedTitles.length +
          settings.importMemory.ignoredTitles.length >
        0 ? (
          <Button
            compact
            variant="danger"
            testID="reset-import-memory"
            title="Сбросить память импорта"
            disabled={busy}
            onPress={() =>
              run(async () => {
                const ok = await confirm(
                  'Сбросить память импорта?',
                  'Запомненные имена и правила отбора календаря будут очищены. Существующие клиенты и записи не изменятся.',
                  'Сбросить',
                  true,
                );
                if (!ok) return;
                const current = await services.store.getSettings();
                await saveSettings({
                  ...current,
                  importMemory: { personNames: [], includedTitles: [], ignoredTitles: [] },
                });
              })
            }
          />
        ) : null}
      </Card>
    </Screen>
  );
}
