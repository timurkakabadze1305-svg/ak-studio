/** Навигация. Внешние переходы (уведомление, «Поделиться») приходят через pendingRoute. */
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNavigationContainerRef, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import type { Settings } from '../domain/types';
import type { AppServices } from '../services/app';
import { checkDueRemindersAndRing, installIcqGestureUnlock } from '../services/icqSound';
import { AppProvider, useApp } from './context';
import type { PendingRoute, RootStackParamList, TabParamList } from './navigation';
import { AddClientScreen } from './screens/AddClientScreen';
import { AppointmentEditScreen } from './screens/AppointmentEditScreen';
import { AppointmentScreen } from './screens/AppointmentScreen';
import { CalendarScreen } from './screens/CalendarScreen';
import { ClientScreen } from './screens/ClientScreen';
import { ClientsScreen } from './screens/ClientsScreen';
import { ImportScreen } from './screens/ImportScreen';
import { OnboardingScreen } from './screens/OnboardingScreen';
import { SendScreen } from './screens/SendScreen';
import { ServiceEditScreen } from './screens/ServiceEditScreen';
import { ServicesScreen } from './screens/ServicesScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { colors } from './theme';

const DAILY_SNAPSHOT_KEY = 'ak_studio_daily_snapshot_v1';
const LAST_FILE_BACKUP_KEY = 'ak_studio_last_file_backup_v1';

async function runDailySnapshotAndPersist(services: AppServices): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      await navigator.storage.persist().catch(() => false);
    }
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(DAILY_SNAPSHOT_KEY);
    const nowMs = Date.now();
    let shouldSave = true;
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { savedAt?: number };
        if (parsed.savedAt && nowMs - parsed.savedAt < 23 * 3600 * 1000) shouldSave = false;
      } catch { shouldSave = true; }
    }
    if (!shouldSave) return;
    const [clients, catalog, settings] = await Promise.all([
      services.store.listClients(),
      services.store.listServices(),
      services.store.getSettings(),
    ]);
    localStorage.setItem(DAILY_SNAPSHOT_KEY, JSON.stringify({
      savedAt: nowMs,
      payload: JSON.stringify({ version: 1, savedAt: nowMs, settingsLastBackupAt: settings.lastBackupAt, clients, services: catalog }),
    }));
  } catch {}
}

function shouldShowBackupPrompt(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const lastFileMs = Number(localStorage.getItem(LAST_FILE_BACKUP_KEY) || 0);
    return !lastFileMs || Date.now() - lastFileMs > 3 * 86400 * 1000;
  } catch { return false; }
}

async function exportBackupFileNow(services: AppServices): Promise<void> {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return;
  const [clients, catalog, settings] = await Promise.all([
    services.store.listClients(),
    services.store.listServices(),
    services.store.getSettings(),
  ]);
  const json = JSON.stringify({ app: 'AK Studio', exportedAt: new Date().toISOString(), settings, clients, services: catalog }, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const d = new Date();
  const stamp = String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  a.href = url;
  a.download = 'ak-studio-backup-' + stamp + '.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LAST_FILE_BACKUP_KEY, String(Date.now()));
  } catch {}
}

function GuardianOverlay({ services }: { services: AppServices }) {
  const [showBackupBtn, setShowBackupBtn] = useState(false);
  const syncGuards = useCallback(() => {
    runDailySnapshotAndPersist(services).then(() => setShowBackupBtn(shouldShowBackupPrompt()));
  }, [services]);
  useEffect(() => {
    const cleanupUnlock = installIcqGestureUnlock();
    syncGuards();
    checkDueRemindersAndRing(services);
    const timer = setInterval(() => { checkDueRemindersAndRing(services); syncGuards(); }, 20000);
    const onFocus = () => { syncGuards(); checkDueRemindersAndRing(services); };
    if (typeof window !== 'undefined') window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      cleanupUnlock();
      if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus);
    };
  }, [services, syncGuards]);
  if (!showBackupBtn) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: 10, left: 12, right: 12, zIndex: 999, alignItems: 'flex-end' }}>
      <Pressable testID="floating-backup-reminder" onPress={async () => { await exportBackupFileNow(services); setShowBackupBtn(false); }} style={{ backgroundColor: '#1f2447', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20 }}>
        <Text style={{ color: '#ffffff', fontSize: 13, fontWeight: '600' }}>{"\u0421\u0434\u0435\u043b\u0430\u0439 \u0431\u044d\u043a\u0430\u043f"}</Text>
      </Pressable>
    </View>
  );
}
const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

const THEME = {
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, primary: colors.primary, background: colors.background },
};

const icon = (symbol: string) =>
  function TabIcon({ focused }: { focused: boolean }) {
    return <Text style={{ fontSize: 18, opacity: focused ? 1 : 0.5 }}>{symbol}</Text>;
  };

function Tabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        // В браузере стандартной высоты не хватает: подписи под значками обрезаются.
        tabBarStyle: Platform.OS === 'web' ? { height: 62, paddingBottom: 6 } : undefined,
      }}
    >
      <Tab.Screen name="Calendar" component={CalendarScreen} options={{ title: 'Календарь', tabBarIcon: icon('📅') }} />
      <Tab.Screen name="Clients" component={ClientsScreen} options={{ title: 'Клиенты', tabBarIcon: icon('👤') }} />
      <Tab.Screen name="Services" component={ServicesScreen} options={{ title: 'Услуги', tabBarIcon: icon('✂️') }} />
      <Tab.Screen name="Settings" component={SettingsScreen} options={{ title: 'Настройки', tabBarIcon: icon('⚙️') }} />
    </Tab.Navigator>
  );
}

function Navigator({
  pendingRoute, onRouteHandled,
}: {
  pendingRoute: PendingRoute | null;
  onRouteHandled: () => void;
}) {
  const { settings } = useApp();
  const [navigationRef] = useState(() => createNavigationContainerRef<RootStackParamList>());
  const [ready, setReady] = useState(false);
  const onboarded = settings.onboardingDone;

  useEffect(() => {
    // До окончания онбординга переход ждёт своей очереди и не теряется.
    if (!pendingRoute || !ready || !onboarded) return;
    switch (pendingRoute.screen) {
      case 'AddClient':
        navigationRef.navigate('AddClient', pendingRoute.params);
        break;
      case 'Appointment':
        navigationRef.navigate('Appointment', pendingRoute.params);
        break;
      case 'Send':
        navigationRef.navigate('Send', pendingRoute.params);
        break;
    }
    onRouteHandled();
  }, [pendingRoute, ready, onboarded]);

  return (
    <NavigationContainer ref={navigationRef} theme={THEME} onReady={() => setReady(true)}>
      <Stack.Navigator
        screenOptions={({ navigation, route }) => ({
          headerBackButtonDisplayMode: 'minimal',
          headerLeft: ({ canGoBack }) =>
            canGoBack && route.name !== 'Tabs' && route.name !== 'Onboarding' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Назад"
                hitSlop={10}
                onPress={() => navigation.goBack()}
                style={{ paddingHorizontal: 10, paddingVertical: 4, marginRight: 6 }}
              >
                <Text style={{ fontSize: 20, color: colors.primary, fontWeight: '600' }}>←</Text>
              </Pressable>
            ) : null,
        })}
      >
        {!onboarded ? (
          <>
            <Stack.Screen name="Onboarding" component={OnboardingScreen} options={{ title: 'Настройка' }} />
            <Stack.Screen name="Import" component={ImportScreen} options={{ title: 'Перенос данных' }} />
          </>
        ) : (
          <>
            <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
            <Stack.Screen name="AddClient" component={AddClientScreen} options={{ title: 'Новый клиент' }} />
            <Stack.Screen name="Client" component={ClientScreen} options={{ title: 'Клиент' }} />
            <Stack.Screen name="Appointment" component={AppointmentScreen} options={{ title: 'Запись' }} />
            <Stack.Screen name="AppointmentEdit" component={AppointmentEditScreen} options={{ title: 'Запись' }} />
            <Stack.Screen name="Send" component={SendScreen} options={{ title: 'Сообщение' }} />
            <Stack.Screen name="ServiceEdit" component={ServiceEditScreen} options={{ title: 'Услуга' }} />
            <Stack.Screen name="Import" component={ImportScreen} options={{ title: 'Перенос данных' }} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

export function AppRoot({
  services, initialSettings, pendingRoute = null, onRouteHandled = () => {},
}: {
  services: AppServices;
  initialSettings: Settings;
  pendingRoute?: PendingRoute | null;
  onRouteHandled?: () => void;
}) {
  return (
    <AppProvider services={services} initialSettings={initialSettings}>
      <View style={{ flex: 1 }}>
        <Navigator pendingRoute={pendingRoute} onRouteHandled={onRouteHandled} />
        <GuardianOverlay services={services} />
      </View>
    </AppProvider>
  );
}
