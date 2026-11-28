/** Навигация. Внешние переходы (уведомление, «Поделиться») приходят через pendingRoute. */
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNavigationContainerRef, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import type { Settings } from '../domain/types';
import type { AppServices } from '../services/app';
import {
  checkDueRemindersAndRing,
  dismissDueReminder,
  installIcqGestureUnlock,
  subscribeDueReminders,
  type DueReminderAlert,
} from '../services/icqSound';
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

const SILENT_SNAPSHOT_KEY = 'ak_studio_silent_snapshot_v2';
const LAST_FILE_BACKUP_KEY = 'ak_studio_last_file_backup_v1';

interface SilentSnapshotData {
  savedAt: number;
  clients: unknown[];
  services: unknown[];
  agendaItems: unknown[];
}

function readSilentSnapshot(): SilentSnapshotData | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SILENT_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SilentSnapshotData;
    if (!parsed || typeof parsed.savedAt !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function autoRestoreIfStoreEmpty(services: AppServices): Promise<boolean> {
  try {
    const snap = readSilentSnapshot();
    if (!snap) return false;
    const hasSnapData =
      (Array.isArray(snap.clients) && snap.clients.length > 0) ||
      (Array.isArray(snap.services) && snap.services.length > 0) ||
      (Array.isArray(snap.agendaItems) && snap.agendaItems.length > 0);
    if (!hasSnapData) return false;

    const [currentClients, currentServices] = await Promise.all([
      services.store.listClients(),
      services.store.listServices(),
    ]);
    if (currentClients.length > 0 || currentServices.length > 0) return false;

    const storeAny = services.store as unknown as Record<string, unknown>;
    if (typeof storeAny.importSnapshot === 'function') {
      await (storeAny.importSnapshot as (d: SilentSnapshotData) => Promise<void>)(snap);
      return true;
    }
    if (typeof storeAny.restore === 'function') {
      await (storeAny.restore as (d: SilentSnapshotData) => Promise<void>)(snap);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function runSilentAutoBackup(services: AppServices): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      await navigator.storage.persist().catch(() => false);
    }
    if (typeof localStorage === 'undefined') return;
    const now = services.now();
    const nowMs = Date.now();
    const [clients, catalog, agendaItems] = await Promise.all([
      services.store.listClients(),
      services.store.listServices(),
      services.agenda.list(new Date(now.getTime() - 30 * 86_400_000), new Date(now.getTime() + 180 * 86_400_000)).catch(() => []),
    ]);
    const prev = readSilentSnapshot();
    const currentTotal = clients.length + catalog.length + agendaItems.length;
    const prevTotal = prev ? (prev.clients?.length || 0) + (prev.services?.length || 0) + (prev.agendaItems?.length || 0) : 0;
    if (currentTotal === 0 && prevTotal > 0) return;

    const snapshot: SilentSnapshotData = {
      savedAt: nowMs,
      clients,
      services: catalog,
      agendaItems,
    };
    localStorage.setItem(SILENT_SNAPSHOT_KEY, JSON.stringify(snapshot));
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
  const now = services.now();
  const [clients, catalog, settings, agendaItems] = await Promise.all([
    services.store.listClients(),
    services.store.listServices(),
    services.store.getSettings(),
    services.agenda.list(new Date(now.getTime() - 30 * 86_400_000), new Date(now.getTime() + 180 * 86_400_000)).catch(() => []),
  ]);
  const json = JSON.stringify({
    app: 'AK Studio',
    exportedAt: new Date().toISOString(),
    settings,
    clients,
    services: catalog,
    agendaItems,
  }, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const d = new Date();
  const stamp =
    String(d.getFullYear()) +
    String(d.getMonth() + 1).padStart(2, '0') +
    String(d.getDate()).padStart(2, '0') +
    '-' +
    String(d.getHours()).padStart(2, '0') +
    String(d.getMinutes()).padStart(2, '0');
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
  const [alerts, setAlerts] = useState<DueReminderAlert[]>([]);
  const { refresh } = useApp();

  const tickGuards = useCallback(async () => {
    await runSilentAutoBackup(services);
    setShowBackupBtn(shouldShowBackupPrompt());
    await checkDueRemindersAndRing(services);
  }, [services]);

  useEffect(() => {
    return subscribeDueReminders(setAlerts);
  }, []);

  useEffect(() => {
    const cleanupUnlock = installIcqGestureUnlock();
    let active = true;
    (async () => {
      const restored = await autoRestoreIfStoreEmpty(services);
      if (restored && active) await refresh();
      if (active) await tickGuards();
    })();
    const timer = setInterval(() => { tickGuards(); }, 15000);
    const onFocus = () => { tickGuards(); };
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        tickGuards();
      }
    };
    const onPageShow = () => { tickGuards(); };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onFocus);
      window.addEventListener('pageshow', onPageShow);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      active = false;
      clearInterval(timer);
      cleanupUnlock();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocus);
        window.removeEventListener('pageshow', onPageShow);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [services, tickGuards, refresh]);

  const topAlert = alerts[0] || null;
  if (!showBackupBtn && !topAlert) return null;

  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: 10, left: 12, right: 12, zIndex: 999, gap: 8 }}>
      {showBackupBtn ? (
        <View style={{ alignItems: 'flex-end' }}>
          <Pressable
            testID="floating-backup-reminder"
            onPress={async () => { await exportBackupFileNow(services); setShowBackupBtn(false); }}
            style={{ backgroundColor: '#1f2447', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20 }}
          >
            <Text style={{ color: '#ffffff', fontSize: 13, fontWeight: '600' }}>Сделай бэкап</Text>
          </Pressable>
        </View>
      ) : null}
      {topAlert ? (
        <View
          testID="icq-reminder-banner"
          style={{
            backgroundColor: topAlert.kind === 'client' ? '#16294a' : '#261b47',
            borderRadius: 16,
            padding: 12,
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.16)',
            gap: 4,
          }}
        >
          <Text style={{ color: '#ffffff', fontSize: 14, fontWeight: '700' }}>{topAlert.title}</Text>
          <Text style={{ color: '#d8def5', fontSize: 12 }}>{topAlert.subtitle}</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 4 }}>
            <Pressable
              onPress={() => dismissDueReminder(topAlert.id)}
              style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.14)' }}
            >
              <Text style={{ color: '#ffffff', fontSize: 12, fontWeight: '600' }}>Понятно</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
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
