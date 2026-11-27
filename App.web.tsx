import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Settings } from './src/domain/types';
import { registerBackgroundSync } from './src/platform/background';
import { getServices } from './src/platform/bootstrap';
import { configureNotifications } from './src/platform/notifications';
import type { AppServices } from './src/services/app';
import { errorMessage } from './src/services/errors';
import { AppRoot } from './src/ui/AppRoot';
import { Banner, Button, styles } from './src/ui/components';
import { routeForNotification, type PendingRoute } from './src/ui/navigation';

configureNotifications();

function Main() {
  const [loaded, setLoaded] = useState<{ services: AppServices; settings: Settings } | null>(null);
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState<PendingRoute | null>(null);

  const load = useCallback(async () => {
    setFailure('');
    try {
      const services = await getServices();
      setLoaded({ services, settings: await services.store.getSettings() });
      void registerBackgroundSync();
    } catch (error) {
      setFailure(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Переход по клику на уведомление из Service Worker.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; payload?: unknown } | null;
      if (data?.type !== 'NOTIFICATION_CLICK') return;
      const payload = data.payload;
      const route = routeForNotification(
        typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : null,
      );
      if (route) setPending(route);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, []);

  if (!loaded) {
    return (
      <View style={[styles.screen, styles.content, { justifyContent: 'center' }]}>
        {failure ? (
          <>
            <Banner tone="danger" text={failure} />
            <Button title="Повторить" onPress={() => void load()} />
          </>
        ) : (
          <ActivityIndicator size="large" />
        )}
      </View>
    );
  }

  return (
    <AppRoot
      services={loaded.services}
      initialSettings={loaded.settings}
      pendingRoute={pending}
      onRouteHandled={() => setPending(null)}
    />
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}
