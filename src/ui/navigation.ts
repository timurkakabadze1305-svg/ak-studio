import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import type { ContactDraft } from '../domain/contactText';
import type { MessageType } from '../domain/types';

export type RootStackParamList = {
  Onboarding: undefined;
  Tabs: undefined;
  /** clientId — изменение существующего; draft — данные из «Поделиться». */
  AddClient: { clientId?: string; draft?: ContactDraft; receivedAt?: number } | undefined;
  Client: { clientId: string };
  Appointment: { eventKey: string };
  AppointmentEdit: { mode: 'create' | 'edit' | 'link'; eventKey?: string; clientId?: string; date?: number };
  Send: { eventKey?: string; clientId?: string; type: MessageType };
  ServiceEdit: { serviceId?: string } | undefined;
  Import: { section?: ImportSection } | undefined;
};

export type ImportSection = 'calendar' | 'list' | 'backup';

export type TabParamList = {
  Calendar: undefined;
  Clients: undefined;
  Services: undefined;
  Settings: undefined;
};

export type ScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>;

/** Переход, пришедший извне: нажатие на уведомление или «Поделиться». */
export type PendingRoute =
  | { screen: 'AddClient'; params: RootStackParamList['AddClient'] }
  | { screen: 'Appointment'; params: RootStackParamList['Appointment'] }
  | { screen: 'Send'; params: RootStackParamList['Send'] };

/** Куда ведёт нажатие на уведомление; null — просто открыть приложение. */
export function routeForNotification(data: Record<string, unknown> | null | undefined): PendingRoute | null {
  const key = typeof data?.eventKey === 'string' ? data.eventKey : '';
  if (!key) return null;
  if (data?.kind === 'client') return { screen: 'Send', params: { eventKey: key, type: 'client_reminder' } };
  if (data?.kind === 'master') return { screen: 'Appointment', params: { eventKey: key } };
  return null;
}
