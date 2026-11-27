/** Навигация. Внешние переходы (уведомление, «Поделиться») приходят через pendingRoute. */
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNavigationContainerRef, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useEffect, useState } from 'react';
import { Platform, Pressable, Text } from 'react-native';

import type { Settings } from '../domain/types';
import type { AppServices } from '../services/app';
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
      <Navigator pendingRoute={pendingRoute} onRouteHandled={onRouteHandled} />
    </AppProvider>
  );
}
