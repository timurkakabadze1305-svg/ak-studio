import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

import { CURRENCIES, currencySymbol, type CurrencyCode } from '../../domain/currency';
import type { Service } from '../../domain/types';
import { buildService, type ServiceForm } from '../../services/validation';
import { Body, Button, Chip, Chips, Field, Screen } from '../components';
import { useAction, useApp } from '../context';
import { confirm } from '../dialogs';
import type { ScreenProps } from '../navigation';

const PRESETS = [30, 45, 60, 90, 120, 180];

export function ServiceEditScreen({ navigation, route }: ScreenProps<'ServiceEdit'>) {
  const serviceId = route.params?.serviceId;
  const { services, settings, refresh } = useApp();
  const { busy, run } = useAction();
  const [existing, setExisting] = useState<Service | null>(null);
  const [form, setForm] = useState<ServiceForm>({
    name: '',
    duration: '60',
    price: '',
    currency: settings.currency,
    preparation: '',
  });

  useEffect(() => {
    navigation.setOptions({ title: serviceId ? 'Изменить услугу' : 'Новая услуга' });
    if (!serviceId) return;
    void run(async () => {
      const service = await services.store.getService(serviceId);
      if (!service) return;
      setExisting(service);
      setForm({
        name: service.name,
        duration: String(service.durationMin),
        price: service.price === null ? '' : String(service.price),
        currency: service.currency ?? settings.currency,
        preparation: service.preparation,
      });
    });
  }, [serviceId]);

  const set = (key: keyof ServiceForm) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const currency: CurrencyCode = form.currency ?? settings.currency;

  const save = () =>
    run(async () => {
      await services.store.saveService(buildService({ ...form, currency }, existing));
      await refresh();
      navigation.goBack();
    });

  return (
    <Screen
      testID="service-edit"
      footer={
        <View style={{ padding: 12 }}>
          <Button title="Сохранить" testID="save-service" disabled={busy} onPress={save} />
        </View>
      }
    >
      <Field label="Название" testID="service-name" value={form.name} onChangeText={set('name')} />
      <Field
        label="Длительность, минут"
        testID="service-duration"
        value={form.duration}
        onChangeText={set('duration')}
        keyboardType="number-pad"
      />
      <Chips>
        {PRESETS.map((p) => (
          <Chip key={p} label={`${p} мин`} selected={form.duration === String(p)} onPress={() => set('duration')(String(p))} />
        ))}
      </Chips>
      <Field
        label={`Цена, ${currencySymbol(currency)} (необязательно)`}
        testID="service-price"
        value={form.price}
        onChangeText={set('price')}
        keyboardType="decimal-pad"
        hint="Пустая цена в сообщение не попадает."
      />
      <Body>Валюта</Body>
      <Chips>
        {CURRENCIES.map((c) => (
          <Chip
            key={c.code}
            testID={`service-currency-${c.code}`}
            label={c.title}
            selected={currency === c.code}
            onPress={() => setForm((f) => ({ ...f, currency: c.code }))}
          />
        ))}
      </Chips>
      <Field
        label="Подготовка к процедуре (необязательно)"
        testID="service-preparation"
        value={form.preparation}
        onChangeText={set('preparation')}
        multiline
        placeholder="не мойте голову за 2 часа"
        hint="В сообщении будет: «Не забудьте: …»"
      />
      {existing ? (
        <Button
          variant="danger"
          title="Удалить услугу"
          disabled={busy}
          onPress={() =>
            run(async () => {
              if (!(await confirm('Удалить услугу?', 'Старые записи сохранят её название.', 'Удалить', true))) return;
              await services.store.deleteService(existing.id);
              await refresh();
              navigation.goBack();
            })
          }
        />
      ) : null}
    </Screen>
  );
}
