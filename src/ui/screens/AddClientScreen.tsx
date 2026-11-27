/** Добавление клиента четырьмя способами и изменение существующего. */
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

import { draftFromContact, extractContact, isEmptyDraft, type ContactDraft } from '../../domain/contactText';
import { formatPhone } from '../../domain/phone';
import type { Client } from '../../domain/types';
import { buildClient, type ClientForm } from '../../services/validation';
import { Banner, Button, Card, Chip, Chips, Field, Hint, Row, Screen, SectionTitle } from '../components';
import { useAction, useApp } from '../context';
import { confirmDuplicate } from '../dialogs';
import type { ScreenProps } from '../navigation';

const EMPTY: ClientForm = { name: '', phone: '', telegram: '', notes: '' };

export function AddClientScreen({ navigation, route }: ScreenProps<'AddClient'>) {
  const { services, settings, refresh } = useApp();
  const { busy, run } = useAction();
  const clientId = route.params?.clientId;
  const incoming = route.params?.draft;
  const receivedAt = route.params?.receivedAt;
  const [existing, setExisting] = useState<Client | null>(null);
  const [form, setForm] = useState<ClientForm>(EMPTY);
  const [phones, setPhones] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ text: string; warning: boolean } | null>(null);

  const fill = (draft: ContactDraft, source: string) => {
    if (isEmptyDraft(draft)) {
      setNotice({ text: `${source}: имя и номер не найдены. Заполните поля вручную.`, warning: true });
      return;
    }
    setForm((f) => ({ ...f, name: draft.name, phone: draft.phone, telegram: draft.telegram }));
    setPhones(draft.phones);
    setNotice({
      text: draft.name ? `${source}: поля заполнены, проверьте их.` : `${source}: добавьте имя клиента.`,
      warning: false,
    });
  };

  useEffect(() => {
    navigation.setOptions({ title: clientId ? 'Изменить клиента' : 'Новый клиент' });
    if (!clientId) {
      // «Поделиться» может прийти поверх открытой формы изменения: чужую карточку не перезаписываем.
      if (existing) {
        setExisting(null);
        setForm(EMPTY);
        setPhones([]);
      }
      return;
    }
    void run(async () => {
      const client = await services.store.getClient(clientId);
      if (!client) return;
      setExisting(client);
      setForm({ name: client.name, phone: client.phone, telegram: client.telegram, notes: client.notes });
    });
  }, [clientId]);

  // Идёт после эффекта выше: данные из «Поделиться» заполняют уже очищенную форму.
  useEffect(() => {
    if (incoming) fill(incoming, 'Из «Поделиться»');
  }, [receivedAt]);

  const set = (key: keyof ClientForm) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const fromContacts = () =>
    run(async () => {
      const picked = await services.contacts.pick();
      if (picked) fill(draftFromContact(picked, settings.countryCode), 'Из контактов');
    });

  const fromClipboard = () =>
    run(async () => {
      const text = await services.clipboard.read();
      if (!text.trim()) {
        setNotice({ text: 'Буфер обмена пуст. Скопируйте контакт или текст с номером.', warning: true });
        return;
      }
      fill(extractContact(text, settings.countryCode), 'Из буфера');
    });

  const persist = async (client: Client) => {
    await services.store.saveClient(client);
    if (existing) await services.appointments.renameFutureEvents(client.id, existing.name);
    await refresh();
    if (existing) navigation.goBack();
    else navigation.replace('Client', { clientId: client.id });
  };

  const save = () =>
    run(async () => {
      const client = buildClient(form, settings.countryCode, existing);
      const duplicate = await services.store.findDuplicateClient(client.phone, client.telegram, client.id);
      if (!duplicate) {
        await persist(client);
        return;
      }
      const choice = await confirmDuplicate(duplicate.name);
      if (choice === 'open') navigation.replace('Client', { clientId: duplicate.id });
      else if (choice === 'save') await persist(client);
    });

  return (
    <Screen
      testID="add-client-screen"
      footer={
        <View style={{ padding: 12 }}>
          <Button
            title={existing ? 'Сохранить изменения' : 'Сохранить клиента'}
            testID="save-client"
            disabled={busy}
            onPress={save}
          />
        </View>
      }
    >
      {!clientId ? (
        <Card>
          <SectionTitle>Откуда взять данные</SectionTitle>
          <Row>
            <Button compact variant="secondary" title="Из контактов" testID="from-contacts" disabled={busy} onPress={fromContacts} />
            <Button
              compact
              variant="secondary"
              title="Из «Поделиться»"
              testID="from-share"
              onPress={() =>
                setNotice({
                  text: 'Откройте контакт или сообщение в мессенджере → «Поделиться» → «AK Studio». Эта форма заполнится сама.',
                  warning: false,
                })
              }
            />
            <Button compact variant="secondary" title="Из буфера" testID="from-clipboard" disabled={busy} onPress={fromClipboard} />
            <Button
              compact
              variant="secondary"
              title="Вручную"
              testID="manual"
              onPress={() => {
                setForm(EMPTY);
                setPhones([]);
                setNotice({ text: 'Заполните поля ниже.', warning: false });
              }}
            />
          </Row>
          <Hint>Переписки WhatsApp и Telegram приложение не читает.</Hint>
        </Card>
      ) : null}
      {notice ? <Banner testID="client-notice" tone={notice.warning ? 'warning' : 'info'} text={notice.text} /> : null}

      <Field label="Имя" testID="client-name" value={form.name} onChangeText={set('name')} />
      <Field
        label="Телефон"
        testID="client-phone"
        value={form.phone}
        onChangeText={set('phone')}
        keyboardType="phone-pad"
        placeholder={`${settings.countryCode} …`}
      />
      {phones.length > 1 ? (
        <>
          <Hint>Найдено несколько номеров — выберите нужный:</Hint>
          <Chips>
            {phones.map((p) => (
              <Chip key={p} label={formatPhone(p)} selected={form.phone === p} onPress={() => set('phone')(p)} />
            ))}
          </Chips>
        </>
      ) : null}
      <Field
        label="Username Telegram"
        testID="client-telegram"
        value={form.telegram}
        onChangeText={set('telegram')}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="@username"
      />
      <Field label="Заметки" value={form.notes} onChangeText={set('notes')} multiline />
    </Screen>
  );
}
