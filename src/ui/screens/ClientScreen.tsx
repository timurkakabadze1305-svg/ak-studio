/** Карточка клиента: контакты, история визитов, заметки. */
import React, { useEffect, useState } from 'react';

import { formatDateWithWeekday, formatTime } from '../../domain/dates';
import { appointmentKey } from '../../domain/events';
import type { HistoryItem } from '../../services/appointments';
import { Badge, Body, Button, Card, Field, Hint, Row, Screen, SectionTitle, Title } from '../components';
import { useAction, useApp, useScreenData } from '../context';
import { confirm } from '../dialogs';
import type { ScreenProps } from '../navigation';
import { contactLine } from './ClientsScreen';

export function ClientScreen({ navigation, route }: ScreenProps<'Client'>) {
  const { clientId } = route.params;
  const { services, refresh } = useApp();
  const { busy, run } = useAction();
  const now = services.now();

  const { data, loading, reload } = useScreenData(async () => {
    const client = await services.store.getClient(clientId);
    return { client, history: client ? await services.appointments.history(clientId) : [] };
  }, [clientId]);

  const client = data?.client;
  const [notes, setNotes] = useState('');
  useEffect(() => {
    setNotes(client?.notes ?? '');
  }, [client?.id, client?.notes]);

  if (loading) return <Screen><Hint>Загрузка…</Hint></Screen>;
  if (!client) return <Screen><Hint>Клиент удалён.</Hint></Screen>;

  const upcoming = [...data.history]
    .reverse()
    .find((h) => h.event && h.appointment.status === 'scheduled' && h.event.start > now);

  const statusOf = (item: HistoryItem) => {
    if (item.appointment.status === 'cancelled' || !item.event) return <Badge tone="danger" text="Отменена" />;
    return item.event.start > now ? <Badge text="Предстоит" /> : <Badge tone="success" text="Прошла" />;
  };

  return (
    <Screen testID="client-screen" onRefresh={refresh}>
      <Title>{client.name}</Title>
      <Body>{contactLine(client) || 'Контакты не указаны'}</Body>
      <Row>
        <Button
          compact
          title="Позвонить"
          disabled={!client.phone || busy}
          onPress={() => run(() => services.messenger.call(client.phone))}
        />
        <Button
          compact
          title="Написать"
          testID="client-write"
          onPress={() =>
            navigation.navigate('Send', {
              clientId: client.id,
              eventKey: upcoming ? appointmentKey(upcoming.appointment) : undefined,
              type: 'client_reminder',
            })
          }
        />
        <Button
          compact
          title="+ Запись"
          onPress={() => navigation.navigate('AppointmentEdit', { mode: 'create', clientId: client.id })}
        />
        <Button compact variant="secondary" title="Изменить" onPress={() => navigation.navigate('AddClient', { clientId: client.id })} />
      </Row>

      <Field label="Заметки" value={notes} onChangeText={setNotes} multiline />
      {notes.trim() !== client.notes ? (
        <Button
          variant="secondary"
          title="Сохранить заметки"
          disabled={busy}
          onPress={() =>
            run(async () => {
              await services.store.saveClient({ ...client, notes: notes.trim() });
              reload();
            })
          }
        />
      ) : null}

      <SectionTitle>История</SectionTitle>
      {!data.history.length ? <Hint>Записей пока нет.</Hint> : null}
      {data.history.map((item) => (
        <Card
          key={item.appointment.uid}
          onPress={
            item.event && item.appointment.status === 'scheduled'
              ? () => navigation.navigate('Appointment', { eventKey: appointmentKey(item.appointment) })
              : undefined
          }
        >
          <Body>
            {item.event
              ? `${formatDateWithWeekday(item.event.start, now)}, ${formatTime(item.event.start)}`
              : 'Удалена из календаря'}
          </Body>
          <Hint>{item.serviceName || item.event?.title || 'Услуга не указана'}</Hint>
          {statusOf(item)}
        </Card>
      ))}

      <Button
        variant="danger"
        title="Удалить клиента"
        disabled={busy}
        onPress={() =>
          run(async () => {
            const accepted = await confirm(
              'Удалить клиента?',
              'Карточка и история будут удалены из приложения. События в календаре останутся.',
              'Удалить',
              true,
            );
            if (!accepted) return;
            await services.store.deleteClient(client.id);
            await refresh();
            navigation.goBack();
          })
        }
      />
    </Screen>
  );
}
