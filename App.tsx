import * as Notifications from 'expo-notifications';
import { File } from 'expo-file-system';
import { ShareIntentProvider, useShareIntentContext } from 'expo-share-intent';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Settings } from './src/domain/types';
import { registerBackgroundSync } from './src/platform/background';
import { getServices } from './src/platform/bootstrap';
import { configureNotifications } from './src/platform/notifications';
import type { AppServices } from './src/services/app';
import { errorMessage } from './src/services/errors';
import { readSharedContact, toFileUri } from './src/services/shared';
import { AppRoot } from './src/ui/AppRoot';
import { Banner, Button, styles } from './src/ui/components';
import { showError } from './src/ui/dialogs';
import { routeForNotification, type PendingRoute } from './src/ui/navigation';

configureNotifications();

function Main() {
  const [loaded, setLoaded] = useState<{ services: AppServices; settings: Settings } | null>(null);
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState<PendingRoute | null>(null);
  const { hasShareIntent, shareIntent, resetShareIntent, error: shareError } = useShareIntentContext();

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

  // Нажатия на уведомления, включая то, которым приложение было запущено.
  useEffect(() => {
    const handle = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const route = routeForNotification(response.notification.request.content.data);
      if (route) setPending(route);
      Notifications.clearLastNotificationResponse();
    };
    handle(Notifications.getLastNotificationResponse());
    const subscription = Notifications.addNotificationResponseReceivedListener(handle);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!loaded || !hasShareIntent) return;
    const payload = {
      text: shareIntent.text ?? shareIntent.webUrl,
      title: shareIntent.meta?.title,
      files: shareIntent.files,
    };
    // Сбрасываем сразу: повторная обработка того же «Поделиться» не нужна.
    resetShareIntent();
    void (async () => {
      try {
        const settings = await loaded.services.store.getSettings();
        const draft = await readSharedContact(
          payload,
          (path) => new File(toFileUri(path, loaded.services.system.platform)).text(),
          settings.countryCode,
        );
        setPending({ screen: 'AddClient', params: { draft, receivedAt: Date.now() } });
      } catch (error) {
        showError(error);
      }
    })();
  }, [loaded, hasShareIntent]);

  useEffect(() => {
    if (shareError) showError(new Error(shareError));
  }, [shareError]);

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
    <ShareIntentProvider options={{ resetOnBackground: false }}>
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <Main />
      </SafeAreaProvider>
    </ShareIntentProvider>
  );
}
