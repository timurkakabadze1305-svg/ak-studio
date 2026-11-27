/** Карточка записи: время и дата — из календаря, цена — из карточки услуги. */
import React from 'react';

import { CHANNELS } from '../../domain/channels';
import { formatDateWithWeekday, formatDuration, formatTime } from '../../domain/dates';
import { REMINDER_PRESETS } from '../../domain/defaults';
import { buildAppointmentIcs } from '../../domain/ics';
import { formatPrice } from '../../domain/template';
import { Badge, Banner, Body, Button, Card, Chip, Chips, Hint, Row, Screen, SectionTitle, Title } from '../components';
import { useAction, useApp, useScreenData } from '../context';
import { confirm } from '../dialogs';
import type { ScreenProps } from '../navigation';
import { contactLine } from './ClientsScreen';

export function AppointmentScreen({ navigation, route }: ScreenProps<'Appointment'>) {
  const { eventKey: key } = route.params;
  const { services, settings, refresh } = useApp();
  const { busy, run } = useAction();

  const { data, loading } = useScreenData(async () => {
    const [item, all] = await Promise.all([services.agenda.find(key), services.store.listServices()]);
    return { item, services: all };
  }, [key]);

  if (loading || !data) return <Screen><Hint>Загрузка…</Hint></Screen>;
  const { item } = data;
  if (!item) {
    return (
      <Screen testID="appointment-missing" onRefresh={refresh}>
        <Banner tone="warning" text="Этой записи уже нет в выбранном календаре: её отменили или удалили." />
        <Button title="Назад" onPress={() => navigation.goBack()} />
      </Screen>
    );
  }

  const { event, client, service, appointment, sent } = item;
  const durationMin = Math.round((event.end.getTime() - event.start.getTime()) / 60_000);
  const options = data.services.filter((s) => !s.archived || s.id === service?.id);

  const exportToCalendarIcs = () => {
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return;
    const pad = (n: number) => String(n).padStart(2, '0');
    const summary = [client?.name, service?.name].filter(Boolean).join(' - ') || event.title || '\u0417\u0430\u043f\u0438\u0441\u044c AK Studio';
    const desc = [
      service?.name ? `\u0423\u0441\u043b\u0443\u0433\u0430: ${service.name}` : '',
      client?.phone ? `\u0422\u0435\u043b.: ${client.phone}` : '',
      event.notes || '',
    ].filter(Boolean).join('\n');
    const icsContent = buildAppointmentIcs({
      uid: key,
      summary,
      description: desc,
      start: event.start,
      end: event.end,
      allDay: event.allDay,
    });
    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ak-studio-${event.start.getFullYear()}${pad(event.start.getMonth() + 1)}${pad(event.start.getDate())}.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const changeService = (serviceId: string) =>
    run(async () => {
      if (serviceId === service?.id) return;
      const next = options.find((s) => s.id === serviceId)!;
      const accepted = await confirm(
        'Сменить услугу?',
        `«${next.name}», длительность станет ${formatDuration(next.durationMin)}.`,
        'Сменить',
      );
      if (!accepted) return;
      await services.appointments.update(key, { serviceId });
      await refresh();
    });

  return (
    <Screen testID="appointment-screen" onRefresh={refresh}>
      <Title>{formatDateWithWeekday(event.start, services.now())}</Title>
      <SectionTitle>
        {event.allDay
          ? 'Весь день'
          : durationMin > 0
            ? `${formatTime(event.start)}–${formatTime(event.end)} (${formatDuration(durationMin)})`
            : formatTime(event.start)}
      </SectionTitle>
      {sent ? <Badge tone="success" text="Отправлено" /> : null}
      <Button
        variant="secondary"
        testID="export-ics"
        title="\u0412 \u043a\u0430\u043b\u0435\u043d\u0434\u0430\u0440\u044c iPhone (.ics)"
        disabled={busy}
        onPress={exportToCalendarIcs}
      />

      {client && appointment ? (
        <>
          <Card onPress={() => navigation.navigate('Client', { clientId: client.id })}>
            <SectionTitle>{client.name}</SectionTitle>
            <Body>{contactLine(client) || 'Контакты не указаны'}</Body>
          </Card>
          <Card>
            <SectionTitle>{service?.name ?? 'Услуга не выбрана'}</SectionTitle>
            {service && service.price !== null ? (
              <Body>
                Стоимость: {formatPrice(service.price, appointment.currency ?? service.currency ?? settings.currency)}
              </Body>
            ) : null}
            {service?.preparation ? <Hint>Подготовка: {service.preparation}</Hint> : null}
            {appointment.reminderChannel || appointment.reminderOffsetsMin?.length ? (
              <Hint>
                Напоминание:{' '}
                {CHANNELS.find((c) => c.id === (appointment.reminderChannel ?? settings.defaultChannel))?.title ?? 'WhatsApp'}
                {appointment.reminderOffsetsMin?.length
                  ? ` · ${appointment.reminderOffsetsMin
                      .map((m) => REMINDER_PRESETS.find((p) => p.offsetMin === m)?.label ?? `за ${m} мин`)
                      .join(', ')}`
                  : ''}
              </Hint>
            ) : null}
          </Card>
          <Row>
            <Button
              title="Позвонить"
              testID="call"
              disabled={!client.phone || busy}
              onPress={() => run(() => services.messenger.call(client.phone))}
            />
            <Button title="Написать" testID="write" onPress={() => navigation.navigate('Send', { eventKey: key, type: 'message' })} />
            <Button title="Напомнить" testID="remind" onPress={() => navigation.navigate('Send', { eventKey: key, type: 'client_reminder' })} />
          </Row>
          <Button
            variant="secondary"
            testID="toggle-sent"
            title={sent ? 'Снять отметку «Отправлено»' : 'Отправлено'}
            disabled={busy}
            onPress={() =>
              run(async () => {
                await services.appointments.mark(key, 'client_reminder', !sent);
                await refresh();
              })
            }
          />
          {event.recurring ? (
            <Banner text="Повторяющееся событие: перенести или отменить его можно в приложении календаря." />
          ) : (
            <>
              <SectionTitle>Сменить услугу</SectionTitle>
              <Chips>
                {options.map((s) => (
                  <Chip key={s.id} testID={`change-service-${s.id}`} label={s.name} selected={s.id === service?.id} onPress={() => changeService(s.id)} />
                ))}
              </Chips>
              <Button
                variant="secondary"
                title="Перенести или изменить"
                onPress={() => navigation.navigate('AppointmentEdit', { mode: 'edit', eventKey: key })}
              />
            </>
          )}
        </>
      ) : (
        <>
          <Card>
            <Body>{event.title || 'Без названия'}</Body>
            <Hint>Событие создано в календаре и не привязано к клиенту.</Hint>
          </Card>
          {!event.recurring && !event.allDay ? (
            <Button title="Привязать клиента" testID="link" onPress={() => navigation.navigate('AppointmentEdit', { mode: 'link', eventKey: key })} />
          ) : null}
        </>
      )}

      {!event.recurring ? (
        <>
          <Button
            variant="danger"
            testID="cancel-appointment"
            title="Отменить запись"
            disabled={busy}
            onPress={() =>
              run(async () => {
                const accepted = await confirm(
                  'Отменить запись?',
                  'Событие будет удалено из календаря, запись останется в истории клиента.',
                  'Отменить запись',
                  true,
                );
                if (!accepted) return;
                await services.appointments.cancel(key);
                await refresh();
                navigation.goBack();
              })
            }
          />
          <Button
            variant="danger"
            testID="delete-appointment"
            title="Удалить запись (неявка)"
            disabled={busy}
            onPress={() =>
              run(async () => {
                const accepted = await confirm(
                  'Удалить запись полностью?',
                  'Событие и запись будут полностью удалены (например, при неявке).',
                  'Удалить',
                  true,
                );
                if (!accepted) return;
                await services.appointments.remove(key);
                await refresh();
                navigation.goBack();
              })
            }
          />
        </>
      ) : null}
    </Screen>
  );
}
