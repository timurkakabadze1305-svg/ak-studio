/** Сборка всех сервисов из хранилища и возможностей телефона. */
import type { Store } from '../data/store';
import { AgendaService } from './agenda';
import { AppointmentService } from './appointments';
import { BackupService } from './backup';
import { ImportService } from './importer';
import { MessageService } from './messages';
import type {
  CalendarGateway, ClipboardGateway, ContactsGateway, FilesGateway, Messenger, NotificationGateway, SystemGateway,
} from './ports';
import { SyncService } from './sync';

export interface Gateways {
  calendar: CalendarGateway;
  notifications: NotificationGateway;
  messenger: Messenger;
  contacts: ContactsGateway;
  clipboard: ClipboardGateway;
  system: SystemGateway;
  files: FilesGateway;
  now: () => Date;
}

export interface AppServices extends Gateways {
  store: Store;
  agenda: AgendaService;
  appointments: AppointmentService;
  messages: MessageService;
  sync: SyncService;
  importer: ImportService;
  backup: BackupService;
}

export function createServices(store: Store, gateways: Gateways): AppServices {
  const agenda = new AgendaService(store, gateways.calendar);
  return {
    ...gateways,
    store,
    agenda,
    appointments: new AppointmentService(store, gateways.calendar, agenda, gateways.now),
    messages: new MessageService(store, agenda),
    sync: new SyncService(store, gateways.calendar, gateways.notifications, gateways.now),
    importer: new ImportService(store, gateways.calendar, gateways.now),
    backup: new BackupService(store, gateways.calendar, gateways.now),
  };
}
