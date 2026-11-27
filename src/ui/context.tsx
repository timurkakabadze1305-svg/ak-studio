/** Общее состояние приложения: сервисы, настройки и «версия данных» после синхронизации. */
import { useFocusEffect } from '@react-navigation/native';
import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import type { Settings } from '../domain/types';
import type { AppServices } from '../services/app';
import type { SyncResult } from '../services/sync';
import { showError } from './dialogs';

/** Пока приложение открыто, календарь перечитывается с этим интервалом. */
const REFRESH_INTERVAL_MS = 2 * 60 * 1000;

export interface AppContextValue {
  services: AppServices;
  settings: Settings;
  /** Растёт после каждого изменения данных — экраны перечитывают их. */
  version: number;
  syncResult: SyncResult | null;
  /** Последняя синхронизация завершилась ошибкой. */
  syncFailed: boolean;
  /** Перечитывает настройки, синхронизирует календарь и уведомления. */
  refresh: () => Promise<void>;
  saveSettings: (settings: Settings) => Promise<void>;
}

const Context = createContext<AppContextValue | null>(null);

export function AppProvider({
  services, initialSettings, children,
}: {
  services: AppServices;
  initialSettings: Settings;
  children: ReactNode;
}) {
  const [settings, setSettings] = useState(initialSettings);
  const [version, setVersion] = useState(0);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [syncFailed, setSyncFailed] = useState(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const latest = await services.store.getSettings();
      if (mounted.current) setSettings(latest);
      const result = await services.sync.sync();
      if (mounted.current) {
        setSyncResult(result);
        setSyncFailed(false);
      }
    } catch (error) {
      // Без диалогов поверх работы: на экране календаря появится предупреждение.
      console.warn('Синхронизация не удалась', error);
      if (mounted.current) setSyncFailed(true);
    } finally {
      if (mounted.current) setVersion((v) => v + 1);
    }
  }, [services]);

  const saveSettings = useCallback(
    async (next: Settings) => {
      await services.store.saveSettings(next);
      setSettings(next);
      await refresh();
    },
    [services, refresh],
  );

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh();
    }, REFRESH_INTERVAL_MS);
    return () => {
      mounted.current = false;
      subscription.remove();
      clearInterval(timer);
    };
  }, [refresh]);

  const value = useMemo(
    () => ({ services, settings, version, syncResult, syncFailed, refresh, saveSettings }),
    [services, settings, version, syncResult, syncFailed, refresh, saveSettings],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(Context);
  if (!value) throw new Error('useApp вызван вне AppProvider');
  return value;
}

/** Загружает данные экрана: при появлении, при изменении версии данных и зависимостей. */
export function useScreenData<T>(
  loader: () => Promise<T>,
  deps: unknown[],
): { data: T | undefined; loading: boolean; reload: () => void } {
  const { version } = useApp();
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const key = JSON.stringify([version, nonce, ...deps]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      loaderRef
        .current()
        .then((result) => {
          if (active) setData(() => result);
        })
        .catch((error: unknown) => {
          if (active) showError(error);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }, [key]),
  );

  return { data, loading, reload: useCallback(() => setNonce((n) => n + 1), []) };
}

/** Выполняет действие пользователя: блокирует повторные нажатия и показывает ошибку. */
export function useAction(): { busy: boolean; run: (action: () => Promise<void>) => Promise<void> } {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      showError(error);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, run };
}
