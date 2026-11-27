/** Выбор клиента на экране записи, включая быстрое добавление нового без перехода. */
import React, { useState } from 'react';

import { draftFromContact, extractContact, isEmptyDraft, type ContactDraft } from '../../domain/contactText';
import type { Client } from '../../domain/types';
import { UserError } from '../../services/errors';
import { buildClient, type ClientForm } from '../../services/validation';
import { Body, Button, Card, Field, Hint, Row, SectionTitle } from '../components';
import { useAction, useApp } from '../context';
import { contactLine, filterClients } from './ClientsScreen';

const EMPTY: ClientForm = { name: '', phone: '', telegram: '', notes: '' };
const SHOWN = 6;

export function ClientSelector({
  clients, selectedId, onSelect, onCreated,
}: {
  clients: Client[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onCreated: () => void;
}) {
  const { services, settings } = useApp();
  const { busy, run } = useAction();
  const [query, setQuery] = useState('');
  const [form, setForm] = useState<ClientForm | null>(null);
  const selected = clients.find((c) => c.id === selectedId) ?? null;

  if (selected) {
    return (
      <Card>
        <SectionTitle>{selected.name}</SectionTitle>
        {contactLine(selected) ? <Body>{contactLine(selected)}</Body> : null}
        <Button compact variant="secondary" title="Выбрать другого" onPress={() => onSelect(null)} />
      </Card>
    );
  }

  const fill = (draft: ContactDraft) => {
    if (isEmptyDraft(draft)) throw new UserError('Имя и номер не найдены.');
    setForm({ ...EMPTY, name: draft.name, phone: draft.phone, telegram: draft.telegram });
  };

  if (form) {
    const set = (key: keyof ClientForm) => (value: string) => setForm({ ...form, [key]: value });
    return (
      <Card>
        <SectionTitle>Новый клиент</SectionTitle>
        <Row>
          <Button
            compact
            variant="secondary"
            title="Из контактов"
            disabled={busy}
            onPress={() =>
              run(async () => {
                const picked = await services.contacts.pick();
                if (picked) fill(draftFromContact(picked, settings.countryCode));
              })
            }
          />
          <Button
            compact
            variant="secondary"
            title="Из буфера"
            disabled={busy}
            onPress={() => run(async () => fill(extractContact(await services.clipboard.read(), settings.countryCode)))}
          />
        </Row>
        <Field label="Имя" testID="quick-name" value={form.name} onChangeText={set('name')} />
        <Field label="Телефон" testID="quick-phone" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
        <Field label="Username Telegram" value={form.telegram} onChangeText={set('telegram')} autoCapitalize="none" autoCorrect={false} />
        <Row>
          <Button
            compact
            title="Добавить клиента"
            testID="quick-save"
            disabled={busy}
            onPress={() =>
              run(async () => {
                const client = buildClient(form, settings.countryCode);
                const duplicate = await services.store.findDuplicateClient(client.phone, client.telegram);
                if (duplicate) {
                  onSelect(duplicate.id);
                  throw new UserError(`Такой номер уже есть у клиента «${duplicate.name}» — он выбран.`);
                }
                await services.store.saveClient(client);
                onCreated();
                onSelect(client.id);
                setForm(null);
              })
            }
          />
          <Button compact variant="secondary" title="Отмена" onPress={() => setForm(null)} />
        </Row>
      </Card>
    );
  }

  const found = filterClients(clients, query);
  return (
    <Card>
      <Field label="Клиент" testID="client-search" value={query} onChangeText={setQuery} placeholder="Поиск по имени или номеру" />
      {found.slice(0, SHOWN).map((c) => (
        <Button key={c.id} compact variant="secondary" title={c.name} testID={`pick-client-${c.id}`} onPress={() => onSelect(c.id)} />
      ))}
      {found.length > SHOWN ? <Hint>Ещё {found.length - SHOWN} — уточните поиск.</Hint> : null}
      <Button compact title="+ Новый клиент" testID="quick-new-client" onPress={() => setForm({ ...EMPTY, name: query.trim() })} />
    </Card>
  );
}
