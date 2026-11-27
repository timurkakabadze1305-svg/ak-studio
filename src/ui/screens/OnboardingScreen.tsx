import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useEffect, useState } from 'react';

import type { CalendarInfo } from '../../domain/types';
import type { PermissionState } from '../../services/ports';
import { CalendarPicker } from '../CalendarPicker';
import { Badge, Body, Button, Card, Hint, Screen, SectionTitle, Title } from '../components';
import { useAction, useApp, useScreenData } from '../context';
import { TransferCard } from '../import/TransferCard';
import type { RootStackParamList } from '../navigation';

interface Status {
  calendar: PermissionState;
  notifications: PermissionState;
  exactAlarms: boolean;
  calendars: CalendarInfo[];
}

export function OnboardingScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { services, settings, saveSettings } = useApp();
  const { busy, run } = useAction();
  const [selected, setSelected] = useState<string | null>(settings.calendarId);

  const { data, reload } = useScreenData<Status>(async () => {
    const calendar = await services.calendar.getPermission();
    return {
      calendar,
      notifications: await services.notifications.getPermission(),
      exactAlarms: await services.system.hasExactAlarms(),
      calendars: calendar === 'granted' ? await services.calendar.listCalendars() : [],
    };
  }, []);

  const request = (action: () => Promise<unknown>) =>
    run(async () => {
      await action();
      reload();
    });

  // Выбирать не из чего — единственный доступный календарь отмечается сам.
  useEffect(() => {
    const writable = data?.calendars.filter((c) => c.writable) ?? [];
    if (!selected && writable.length === 1) setSelected(writable[0]!.id);
  }, [data]);

  const ready = data?.calendar === 'granted' && data.calendars.some((c) => c.id === selected && c.writable);
  const inBrowser = Boolean(services.calendar.ownsEvents);

  return (
    <Screen testID="onboarding">
      <Title>AK Studio</Title>
      <Body>
        {inBrowser
          ? 'Записи, клиенты и настройки хранятся только в этом браузере. Время от времени сохраняйте резервную копию.'
          : 'Записи хранятся в Google Календаре на телефоне. Клиенты, услуги и настройки — только на этом устройстве.'}
      </Body>

      <Card>
        <SectionTitle>1. Календарь</SectionTitle>
        {data?.calendar === 'granted' ? (
          <>
            <Badge tone="success" text="Доступ разрешён" />
            <Hint>Выберите календарь, в котором будут записи.</Hint>
            <CalendarPicker calendars={data.calendars} selected={selected} onSelect={setSelected} />
          </>
        ) : (
          <>
            <Hint>Аккаунт Google должен быть добавлен в настройках телефона, синхронизация календаря — включена.</Hint>
            <Button
              title="Разрешить доступ к календарю"
              testID="grant-calendar"
              disabled={busy}
              onPress={() => request(() => services.calendar.requestPermission())}
            />
            {data?.calendar === 'denied' ? (
              <Button variant="secondary" title="Открыть настройки телефона" onPress={() => request(() => services.system.openAppSettings())} />
            ) : null}
          </>
        )}
      </Card>

      <Card>
        <SectionTitle>2. Уведомления</SectionTitle>
        {data?.notifications === 'granted' ? (
          <Badge tone="success" text="Разрешены" />
        ) : (
          <>
            <Hint>Без разрешения напоминания не будут приходить.</Hint>
            <Button
              title="Разрешить уведомления"
              testID="grant-notifications"
              disabled={busy}
              onPress={() => request(() => services.notifications.requestPermission())}
            />
            {data?.notifications === 'denied' ? (
              <Button variant="secondary" title="Открыть настройки телефона" onPress={() => request(() => services.system.openAppSettings())} />
            ) : null}
          </>
        )}
      </Card>

      {services.system.platform === 'android' ? (
        <Card>
          <SectionTitle>3. Точные будильники</SectionTitle>
          {data?.exactAlarms ? (
            <Badge tone="success" text="Разрешены" />
          ) : (
            <>
              <Hint>Android 14 и новее: без этого разрешения напоминания могут опаздывать.</Hint>
              <Button
                title="Разрешить точные будильники"
                variant="secondary"
                disabled={busy}
                onPress={() => request(() => services.system.requestExactAlarms())}
              />
            </>
          )}
        </Card>
      ) : null}

      <TransferCard
        withRestore
        disabled={busy || !ready}
        onOpen={(section) =>
          run(async () => {
            // Переносу нужен календарь, куда класть записи.
            await saveSettings({ ...(await services.store.getSettings()), calendarId: selected });
            navigation.navigate('Import', { section });
          })
        }
      />

      <Button
        title="Начать работу"
        testID="finish-onboarding"
        disabled={busy || !ready}
        onPress={() =>
          // Свежие настройки: при переносе они могли измениться (например, восстановлены из копии).
          run(async () =>
            saveSettings({ ...(await services.store.getSettings()), calendarId: selected, onboardingDone: true }),
          )
        }
      />
      {!ready ? <Hint>Чтобы продолжить, разрешите доступ к календарю и выберите календарь.</Hint> : null}
    </Screen>
  );
}
