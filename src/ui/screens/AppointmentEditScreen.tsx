/** Создание, изменение и привязка записи — всё на одном экране. */
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

import { CURRENCIES, type CurrencyCode } from '../../domain/currency';
import { buildAppointmentIcs } from '../../domain/ics';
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
  const [customDurationText, setCustomDurationText] = useState('');
  const [customStepText, setCustomStepText] = useState('');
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
  const parsedCustomDuration = Number.parseInt(customDurationText.replace(/[^0-9]/g, ''), 10);
  const manualDurationMin =
    customDurationText.trim() && Number.isFinite(parsedCustomDuration) && parsedCustomDuration > 0 && parsedCustomDuration <= 1440
      ? parsedCustomDuration
      : null;
  const effectiveDurationMin = manualDurationMin ?? duration;

  const parsedCustomStep = Number.parseInt(customStepText.replace(/[^0-9]/g, ''), 10);
  const effectiveStepMin =
    customStepText.trim() && Number.isFinite(parsedCustomStep) && parsedCustomStep >= 1 && parsedCustomStep <= 240
      ? parsedCustomStep
      : settings.slotStepMin;

    const minutes = parseTime(time);
  const start = minutes === null ? null : atMinutes(day, minutes);
  const events = (dayEvents.data ?? []).map((i) => i.event);
  const slots = buildSlots({
    day,
    durationMin: effectiveDurationMin || effectiveStepMin,
    stepMin: effectiveStepMin,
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

  const syncWithCalendar = () => {
    if (!start) {
      throw new UserError('\u0421\u043d\u0430\u0447\u0430\u043b\u0430 \u0432\u044b\u0431\u0435\u0440\u0438\u0442\u0435 \u0432\u0440\u0435\u043c\u044f \u0437\u0430\u043f\u0438\u0441\u0438 (или вв\u0435\u0434\u0438\u0442\u0435 ег\u043e в в\u0438\u0434\u0435 ЧЧ:ММ).');
    }
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return;
    const selectedClient = data.clients.find((c) => c.id === clientId);
    const activeDur = effectiveDurationMin || duration || 60;
    const endDate = addMinutes(start, activeDur);
    const summary =
      [selectedClient?.name, service?.name].filter(Boolean).join(' - ') ||
      item?.event.title ||
      '\u0417\u0430\u043f\u0438\u0441\u044c AK Studio';
    const desc = [
      service?.name ? `\u0423\u0441\u043b\u0443\u0433\u0430: ${service.name}` : '',
      `\u0414\u043b\u0438\u0442\u0435\u043b\u044c\u043d\u043e\u0441\u0442\u044c: ${activeDur} \u043c\u0438\u043d`,
      selectedClient?.phone ? `\u0422\u0435\u043b.: ${selectedClient.phone}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const icsContent = buildAppointmentIcs({
      uid: key || `draft-${start.getTime()}`,
      summary,
      description: desc,
      start,
      end: endDate,
      allDay: false,
    });
    const pad = (n: number) => String(n).padStart(2, '0');
    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ak-studio-${start.getFullYear()}${pad(start.getMonth() + 1)}${pad(start.getDate())}.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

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
      const conflicts = await services.appointments.conflicts(start, effectiveDurationMin || duration, key);
      if (conflicts.length) {
        const list = conflicts.map((e) => `${formatTime(e.start)}–${formatTime(e.end)} ${e.title}`).join('\n');
        if (!(await confirm('Это время занято', `${list}\n\nВсё равно сохранить?`, 'Сохранить'))) return;
      }
      if (mode === 'create') {
        const eventId = await services.appointments.create({ clientId, serviceId: service.id, start, ...(manualDurationMin ? { durationMin: manualDurationMin } : {}), ...extra });
        await refresh();
        navigation.replace('Appointment', { eventKey: eventId });
      } else {
        await services.appointments.update(key!, {
          clientId,
          serviceId: service.id,
          start: moved ? start : undefined,
          ...(manualDurationMin ? { durationMin: manualDurationMin } : {}),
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
              {formatDateWithWeekday(start)}, {formatTime(start)}–{formatTime(addMinutes(start, effectiveDurationMin || duration))}
            </Hint>
          ) : null}
          <Button
            variant="secondary"
            testID="sync-calendar"
            title="\u0421\u0438\u043d\u0445\u0440\u043e\u043d\u0438\u0437\u0430\u0446\u0438\u044f \u0441 \u043a\u0430\u043b\u0435\u043d\u0434\u0430\u0440\u0435\u043c"
            disabled={busy}
            onPress={() => run(async () => syncWithCalendar())}
          />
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
          <Field
            label="\u0412\u0440\u0435\u043c\u044f / \u0434\u043b\u0438\u0442\u0435\u043b\u044c\u043d\u043e\u0441\u0442\u044c \u0432\u0440\u0443\u0447\u043d\u0443\u044e (мин)"
            testID="custom-duration-input"
            value={customDurationText}
            onChangeText={setCustomDurationText}
            keyboardType="number-pad"
            placeholder={String(duration || settings.slotStepMin || 60)}
          />
          <Field
            label="\u0428\u0430\u0433 \u043c\u0435\u0436\u0434\u0443 \u0437\u0430\u043f\u0438\u0441\u044f\u043c\u0438 \u0432\u0440\u0443\u0447\u043d\u0443\u044e (мин)"
            testID="custom-step-input"
            value={customStepText}
            onChangeText={setCustomStepText}
            keyboardType="number-pad"
            placeholder={String(settings.slotStepMin)}
          />
          <Hint>
            {`\u0421\u0435\u0439\u0447\u0430\u0441: д\u043b\u0438\u0442\u0435\u043b\u044c\u043d\u043e\u0441\u0442\u044c ${effectiveDurationMin || duration || settings.slotStepMin} мин, ш\u0430\u0433 с\u0435\u0442\u043a\u0438 ${effectiveStepMin} мин.`}
          </Hint>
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
