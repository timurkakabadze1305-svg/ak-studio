/** Создание, изменение и привязка записи — всё на одном экране. */
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

import { CURRENCIES, type CurrencyCode } from '../../domain/currency';
import { addDays, addMinutes, atMinutes, formatDateWithWeekday, formatDuration, formatTime, minutesToTime, parseTime, startOfDay } from '../../domain/dates';
import { REMINDER_CHANNELS, REMINDER_PRESETS } from '../../domain/defaults';
import { buildSlots } from '../../domain/slots';
import { formatPrice } from '../../domain/template';
import type { ChannelId } from '../../domain/types';
import { UserError } from '../../services/errors';
import { Body, Button, Card, Chip, Chips, Field, Hint, MonthPicker, Screen, SectionTitle } from '../components';
import { useAction, useApp, useScreenData } from '../context';
import { confirm } from '../dialogs';
import type { ScreenProps } from '../navigation';
import { ClientSelector } from './ClientSelector';

export function AppointmentEditScreen({ navigation, route }: ScreenProps<'AppointmentEdit'>) {
  const { mode, eventKey: key, date } = route.params;
  const { services, settings, refresh } = useApp();
  const { busy, run } = useAction();
  const [clientId, setClientId] = useState<string | null>(route.params.clientId ?? null);
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [currency, setCurrency] = useState<CurrencyCode | undefined>(undefined);
  const [reminderChannel, setReminderChannel] = useState<ChannelId>(settings.defaultChannel);
  const [reminderOffsets, setReminderOffsets] = useState<number[]>([]);
  const [day, setDay] = useState(() => startOfDay(date ? new Date(date) : services.now()));
  const [time, setTime] = useState('');
  const [ready, setReady] = useState(mode === 'create');

  const { data, reload } = useScreenData(async () => {
    const [clients, catalog, item] = await Promise.all([
      services.store.listClients(),
      services.store.listServices(),
      key ? services.agenda.find(key) : Promise.resolve(null),
    ]);
    return { clients, catalog, item };
  }, [key]);

  const dayEvents = useScreenData(() => services.agenda.list(day, addDays(day, 1)), [day.getTime()]);

  useEffect(() => {
    navigation.setOptions({
      title: mode === 'create' ? 'Новая запись' : mode === 'link' ? 'Привязать клиента' : 'Изменить запись',
    });
  }, [mode]);

  // Значения существующей записи подставляются один раз, чтобы не затирать выбор мастера.
  useEffect(() => {
    if (ready || !data?.item) return;
    const { event, appointment } = data.item;
    setClientId(appointment?.clientId ?? route.params.clientId ?? null);
    setServiceId(appointment?.serviceId || null);
    setCurrency(appointment?.currency);
    setReminderChannel(appointment?.reminderChannel ?? settings.defaultChannel);
    setReminderOffsets(appointment?.reminderOffsetsMin ?? []);
    setDay(startOfDay(event.start));
    setTime(formatTime(event.start));
    setReady(true);
  }, [data, ready]);

  if (!data) return <Screen><Hint>Загрузка…</Hint></Screen>;
  if (mode !== 'create' && !data.item) return <Screen><Hint>Записи уже нет в календаре.</Hint></Screen>;

  const item = data.item;
  const options = data.catalog.filter((s) => !s.archived || s.id === item?.appointment?.serviceId);
  const service = options.find((s) => s.id === serviceId) ?? null;
  const keepsDuration = mode === 'edit' && item && serviceId === item.appointment?.serviceId;
  const rawEventDuration = item ? Math.round((item.event.end.getTime() - item.event.start.getTime()) / 60_000) : 0;
  const duration =
    keepsDuration || mode === 'link'
      ? rawEventDuration > 0 ? rawEventDuration : service?.durationMin ?? 0
      : service?.durationMin ?? 0;
  const minutes = parseTime(time);
  const start = minutes === null ? null : atMinutes(day, minutes);
  const events = (dayEvents.data ?? []).map((i) => i.event);
  const slots = buildSlots({
    day,
    durationMin: duration || settings.slotStepMin,
    stepMin: settings.slotStepMin,
    workStart: settings.workStart,
    workEnd: settings.workEnd,
    events,
    now: services.now(),
    excludeKey: key,
  });
  const busyList = events.filter((e) => !e.allDay);

  const activeCurrency: CurrencyCode = currency ?? service?.currency ?? settings.currency;
  const toggleOffset = (offsetMin: number) =>
    setReminderOffsets((list) =>
      list.includes(offsetMin) ? list.filter((m) => m !== offsetMin) : [...list, offsetMin].sort((a, b) => b - a),
    );

  const save = () =>
    run(async () => {
      if (!clientId) throw new UserError('Выберите клиента.');
      if (!service) throw new UserError('Выберите услугу.');
      const extra = {
        currency: activeCurrency,
        reminderChannel,
        reminderOffsetsMin: reminderOffsets,
      };
      if (mode === 'link') {
        await services.appointments.link(key!, clientId, service.id, extra);
        await refresh();
        navigation.goBack();
        return;
      }
      if (!start) throw new UserError('Выберите время или введите его в виде ЧЧ:ММ.');
      const moved = !item || start.getTime() !== item.event.start.getTime();
      if (moved && start < services.now()) {
        if (!(await confirm('Время уже прошло', 'Сохранить запись задним числом?', 'Сохранить'))) return;
      }
      const conflicts = await services.appointments.conflicts(start, duration, key);
      if (conflicts.length) {
        const list = conflicts.map((e) => `${formatTime(e.start)}–${formatTime(e.end)} ${e.title}`).join('\n');
        if (!(await confirm('Это время занято', `${list}\n\nВсё равно сохранить?`, 'Сохранить'))) return;
      }
      if (mode === 'create') {
        const eventId = await services.appointments.create({ clientId, serviceId: service.id, start, ...extra });
        await refresh();
        navigation.replace('Appointment', { eventKey: eventId });
      } else {
        await services.appointments.update(key!, {
          clientId,
          serviceId: service.id,
          start: moved ? start : undefined,
          ...extra,
        });
        await refresh();
        navigation.goBack();
      }
    });

  return (
    <Screen
      testID="appointment-edit"
      footer={
        <View style={{ padding: 12, gap: 4 }}>
          {mode !== 'link' && start && service ? (
            <Hint>
              {formatDateWithWeekday(start)}, {formatTime(start)}–{formatTime(addMinutes(start, duration))}
            </Hint>
          ) : null}
          <Button title="Сохранить запись" testID="save-appointment" disabled={busy} onPress={save} />
        </View>
      }
    >
      <SectionTitle>Клиент</SectionTitle>
      <ClientSelector clients={data.clients} selectedId={clientId} onSelect={setClientId} onCreated={reload} />

      <SectionTitle>Услуга</SectionTitle>
      <Chips>
        {options.map((s) => (
          <Chip
            key={s.id}
            testID={`service-${s.id}`}
            label={`${s.name} · ${formatDuration(s.durationMin)}${s.price === null ? '' : ` · ${formatPrice(s.price, s.currency ?? settings.currency)}`}`}
            selected={s.id === serviceId}
            onPress={() => {
              setServiceId(s.id);
              setCurrency(s.currency);
            }}
          />
        ))}
        <Chip label="+ Услуга" onPress={() => navigation.navigate('ServiceEdit')} />
      </Chips>
      {service ? <Hint>Длительность: {formatDuration(duration)}</Hint> : null}

      <SectionTitle>Валюта записи</SectionTitle>
      <Chips>
        {CURRENCIES.map((c) => (
          <Chip
            key={c.code}
            testID={`appointment-currency-${c.code}`}
            label={c.title}
            selected={activeCurrency === c.code}
            onPress={() => setCurrency(c.code)}
          />
        ))}
      </Chips>

      <SectionTitle>Напоминания для записи</SectionTitle>
      <Card>
        <Hint>Канал отправки напоминания:</Hint>
        <Chips>
          {REMINDER_CHANNELS.map((c) => (
            <Chip
              key={c.id}
              testID={`reminder-channel-${c.id}`}
              label={c.title}
              selected={reminderChannel === c.id}
              onPress={() => setReminderChannel(c.id)}
            />
          ))}
        </Chips>
        <Hint>Когда напомнить (можно выбрать несколько):</Hint>
        <Chips>
          {REMINDER_PRESETS.map((p) => (
            <Chip
              key={p.offsetMin}
              testID={`reminder-offset-${p.offsetMin}`}
              label={p.label}
              selected={reminderOffsets.includes(p.offsetMin)}
              onPress={() => toggleOffset(p.offsetMin)}
            />
          ))}
        </Chips>
        <Hint>
          {reminderOffsets.length
            ? `Выбрано напоминаний: ${reminderOffsets.length} (без звука).`
            : 'Если не выбрано — действуют общие правила из настроек.'}
        </Hint>
      </Card>

      {mode === 'link' && item ? (
        <Card>
          <Body>
            Время из календаря: {formatDateWithWeekday(item.event.start)}, {formatTime(item.event.start)}–
            {formatTime(item.event.end)}
          </Body>
        </Card>
      ) : (
        <>
          <SectionTitle>Дата</SectionTitle>
          <MonthPicker key={ready ? 'ready' : 'initial'} value={day} onChange={setDay} />
          <SectionTitle>Время</SectionTitle>
          <Chips>
            {slots.map((slot) => {
              const label = formatTime(slot.start);
              return (
                <Chip
                  key={label}
                  testID={`slot-${label}`}
                  label={label}
                  note={slot.busy ? 'занято' : undefined}
                  faded={slot.past}
                  selected={minutes !== null && minutesToTime(minutes) === label}
                  onPress={() => setTime(label)}
                />
              );
            })}
          </Chips>
          <Field
            label="Другое время (ЧЧ:ММ)"
            testID="time-input"
            value={time}
            onChangeText={setTime}
            keyboardType="numbers-and-punctuation"
            placeholder="14:15"
          />
          <Card>
            <SectionTitle>Занято в этот день</SectionTitle>
            {!busyList.length ? <Hint>Весь день свободен.</Hint> : null}
            {busyList.map((e) => (
              <Body key={`${e.id}-${e.start.getTime()}`}>
                {formatTime(e.start)}–{formatTime(e.end)} {e.title}
              </Body>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}
