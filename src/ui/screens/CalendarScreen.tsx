import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { View } from 'react-native';

import { CHANNELS } from '../../domain/channels';
import { addDays, formatDate, formatDateWithWeekday, formatTime, isSameDay, startOfDay, startOfWeek } from '../../domain/dates';
import { HORIZON_DAYS } from '../../domain/defaults';
import { eventTitle } from '../../domain/events';
import { findDueReminders, rulesFromOffsets, type ReminderSubject } from '../../domain/reminders';
import type { AgendaItem } from '../../services/agenda';
import { Badge, Banner, Body, Button, Card, Hint, Row, Screen, SectionTitle, Segmented, styles } from '../components';
import { useAction, useApp, useScreenData } from '../context';
import { confirm } from '../dialogs';
import type { RootStackParamList } from '../navigation';

type Mode = 'day' | 'week' | 'agenda';

export function EventCard({ item, onPress }: { item: AgendaItem; onPress: () => void }) {
  const { event, client, service } = item;
  const title = client ? eventTitle(client.name, service?.name ?? event.title) : event.title || 'Без названия';
  return (
    <Card testID={`event-${item.key}`} onPress={onPress}>
      <SectionTitle>
        {event.allDay ? 'Весь день' : `${formatTime(event.start)}–${formatTime(event.end)}`}
      </SectionTitle>
      <Body>{title}</Body>
      <Row>
        {item.sent ? <Badge tone="success" text="Отправлено" /> : null}
        {!client && !event.allDay ? <Badge tone="warning" text="Без клиента" /> : null}
        {event.recurring ? <Badge text="Повторяется" /> : null}
      </Row>
    </Card>
  );
}

export function CalendarScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { services, settings, syncResult, syncFailed, refresh } = useApp();
  const { busy, run } = useAction();
  const [mode, setMode] = useState<Mode>('day');
  const [anchor, setAnchor] = useState(() => startOfDay(services.now()));
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);

  const now = services.now();
  const today = startOfDay(now);
  const from = mode === 'day' ? anchor : mode === 'week' ? startOfWeek(anchor) : today;
  const length = mode === 'day' ? 1 : mode === 'week' ? 7 : HORIZON_DAYS;
  const to = addDays(from, length);

  const { data, loading } = useScreenData(
    () => services.agenda.list(from, to),
    [from.getTime(), to.getTime()],
  );

  // Предстоящие записи для беззвучных in-app подсказок о напоминаниях при открытии/работе PWA.
  const upcomingData = useScreenData(
    () => services.agenda.list(now, addDays(now, 7)),
    [today.getTime()],
  );
  const upcomingItems = upcomingData.data ?? [];
  const upcomingByKey = new Map(upcomingItems.map((i) => [i.key, i]));
  const dueSubjects: ReminderSubject[] = upcomingItems.map((item) => ({
    eventKey: item.key,
    start: item.event.start,
    allDay: item.event.allDay,
    label: item.client
      ? eventTitle(item.client.name, item.service?.name ?? item.event.title)
      : item.event.title || 'Без названия',
    linked: item.client !== null,
    sent: item.sent,
    ...(item.appointment?.reminderOffsetsMin?.length
      ? { rules: rulesFromOffsets(item.appointment.reminderOffsetsMin) }
      : {}),
  }));
  const dueReminders = findDueReminders({
    now,
    subjects: dueSubjects,
    rules: settings.reminderRules,
    quietHours: settings.quietHours,
  });

  const dayDeletableCount =
    mode === 'day'
      ? (data ?? []).filter((i) => !i.event.recurring && isSameDay(i.event.start, anchor)).length
      : 0;

  const clearSelectedDay = () =>
    run(async () => {
      const label = formatDateWithWeekday(anchor, today);
      const accepted = await confirm(
        'Очистить день?',
        `Удалить все записи за ${label} (${dayDeletableCount} шт.)?`,
        'Очистить день',
        true,
      );
      if (!accepted) return;
      const res = await services.appointments.clearDay(anchor);
      setCleanupNotice(
        res.eventsDeleted > 0 ? `Удалено записей за день: ${res.eventsDeleted}.` : 'Записей для удаления не найдено.',
      );
      await refresh();
    });

  const clearPastAppointments = () =>
    run(async () => {
      const accepted = await confirm(
        'Очистить прошедшие записи?',
        'Все завершившиеся записи будут удалены. Предстоящие записи не пострадают.',
        'Очистить прошедшие',
        true,
      );
      if (!accepted) return;
      const res = await services.appointments.clearPast();
      setCleanupNotice(
        res.eventsDeleted > 0 ? `Удалено прошедших записей: ${res.eventsDeleted}.` : 'Прошедших записей не найдено.',
      );
      await refresh();
    });

  const days = Array.from({ length }, (_, i) => addDays(from, i)).map((day) => ({
    day,
    items: (data ?? []).filter(
      (i) => isSameDay(i.event.start, day) || (isSameDay(day, from) && i.event.start < from),
    ),
  }));
  const visible = mode === 'agenda' ? days.filter((d) => d.items.length) : days;
  const step = mode === 'week' ? 7 : 1;
  const heading =
    mode === 'day'
      ? formatDateWithWeekday(anchor, today)
      : mode === 'week'
        ? `${formatDate(from)} – ${formatDate(addDays(to, -1))}`
        : `Ближайшие ${HORIZON_DAYS} дней`;

  return (
    <Screen
      testID="calendar-screen"
      onRefresh={refresh}
      footer={
        <View style={{ padding: 12 }}>
          <Button
            title="+ Новая запись"
            testID="new-appointment"
            onPress={() =>
              navigation.navigate('AppointmentEdit', {
                mode: 'create',
                date: (mode === 'agenda' || anchor < today ? today : anchor).getTime(),
              })
            }
          />
        </View>
      }
    >
      {syncResult?.state === 'no_permission' ? (
        <Banner
          tone="danger"
          text="Нет доступа к календарю. Разрешите его в настройках телефона."
          action="Открыть настройки"
          onAction={() => void services.system.openAppSettings()}
        />
      ) : null}
      {syncResult?.state === 'calendar_missing' || syncResult?.state === 'no_calendar' ? (
        <Banner tone="danger" text="Календарь записей не найден. Выберите его на вкладке «Настройки»." />
      ) : null}
      {syncResult?.state === 'calendar_hidden' ? (
        <Banner
          tone="warning"
          text="Календарь записей скрыт. Включите его показ в приложении «Календарь», иначе записи не видны."
        />
      ) : null}
      {syncFailed ? (
        <Banner
          tone="danger"
          text="Не удалось обновить напоминания. Потяните экран вниз, чтобы повторить."
        />
      ) : null}
      {syncResult?.truncated ? (
        <Banner
          tone="info"
          text="Система ограничивает число напоминаний: запланированы ближайшие. Открывайте приложение раз в несколько дней."
        />
      ) : null}
      {cleanupNotice ? <Banner testID="cleanup-notice" tone="success" text={cleanupNotice} /> : null}
      {dueReminders.length > 0 ? (
        <Card testID="due-reminders-card">
          <SectionTitle>Пора напомнить клиентам ({dueReminders.length})</SectionTitle>
          {dueReminders.slice(0, 5).map((r) => {
            const item = upcomingByKey.get(r.eventKey);
            const channelId = item?.appointment?.reminderChannel ?? settings.defaultChannel;
            const channelName = CHANNELS.find((c) => c.id === channelId)?.title ?? 'WhatsApp';
            return (
              <View key={r.eventKey} style={{ gap: 4 }}>
                <Body>
                  {r.label} · {formatDateWithWeekday(r.start, today)} в {formatTime(r.start)}
                </Body>
                <Row>
                  <Button
                    compact
                    title={`Напомнить (${channelName})`}
                    testID={`due-send-${r.eventKey}`}
                    onPress={() => navigation.navigate('Send', { eventKey: r.eventKey, type: 'client_reminder' })}
                  />
                  <Button
                    compact
                    variant="secondary"
                    title="Отправлено"
                    disabled={busy}
                    onPress={() =>
                      run(async () => {
                        await services.appointments.mark(r.eventKey, 'client_reminder', true);
                        await refresh();
                      })
                    }
                  />
                </Row>
              </View>
            );
          })}
          <Hint>
            Уведомления в PWA без звука и показываются, пока приложение открыто. Авторассылка в браузере недоступна —
            кнопка подготовит текст для отправки вручную.
          </Hint>
        </Card>
      ) : null}

      <Segmented
        options={[
          { id: 'day', title: 'День' },
          { id: 'week', title: 'Неделя' },
          { id: 'agenda', title: `${HORIZON_DAYS} дней` },
        ]}
        value={mode}
        onChange={setMode}
      />
      {mode !== 'agenda' ? (
        <View style={styles.monthHeader}>
          <Button compact variant="secondary" title="‹" testID="period-prev" onPress={() => setAnchor(addDays(anchor, -step))} />
          <SectionTitle>{heading}</SectionTitle>
          <Button compact variant="secondary" title="›" testID="period-next" onPress={() => setAnchor(addDays(anchor, step))} />
        </View>
      ) : (
        <SectionTitle>{heading}</SectionTitle>
      )}
      {mode !== 'agenda' && !isSameDay(anchor, today) ? (
        <Button compact variant="secondary" title="Сегодня" onPress={() => setAnchor(today)} />
      ) : null}
      <Row>
        {mode === 'day' && dayDeletableCount > 0 ? (
          <Button
            compact
            variant="danger"
            title="Очистить день"
            testID="clear-day"
            disabled={busy}
            onPress={clearSelectedDay}
          />
        ) : null}
        <Button
          compact
          variant="secondary"
          title="Очистить прошедшие"
          testID="clear-past"
          disabled={busy}
          onPress={clearPastAppointments}
        />
      </Row>

      {loading ? <Hint>Загрузка…</Hint> : null}
      {!loading && !(data ?? []).length && mode !== 'week' ? <Hint>Записей нет.</Hint> : null}
      {visible.map(({ day, items }) => (
        <View key={day.toISOString()} style={{ gap: 8 }}>
          {mode !== 'day' ? <SectionTitle>{formatDateWithWeekday(day, today)}</SectionTitle> : null}
          {mode === 'week' && !items.length ? <Hint>Свободно</Hint> : null}
          {items.map((item) => (
            <EventCard
              key={item.key}
              item={item}
              onPress={() => navigation.navigate('Appointment', { eventKey: item.key })}
            />
          ))}
        </View>
      ))}
    </Screen>
  );
}
