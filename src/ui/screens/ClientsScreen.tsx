import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { View } from 'react-native';

import { formatPhone } from '../../domain/phone';
import type { Client } from '../../domain/types';
import { Body, Button, Card, Field, Hint, Screen, SectionTitle } from '../components';
import { useApp, useScreenData } from '../context';
import type { RootStackParamList } from '../navigation';

/** Поиск по имени, username и цифрам номера. */
export function filterClients(clients: Client[], query: string): Client[] {
  const text = query.trim().toLowerCase().replace(/ё/g, 'е');
  if (!text) return clients;
  let digits = /^[+\d\s()-]+$/.test(text) ? text.replace(/\D/g, '') : '';
  // «8912…» ищет номер, сохранённый как «+7912…».
  if (digits.startsWith('8') && !text.startsWith('+')) digits = digits.slice(1);
  return clients.filter(
    (c) =>
      c.name.toLowerCase().replace(/ё/g, 'е').includes(text) ||
      c.telegram.toLowerCase().includes(text.replace(/^@/, '')) ||
      (digits.length >= 3 && c.phone.includes(digits)),
  );
}

export function contactLine(client: Client): string {
  return [client.phone ? formatPhone(client.phone) : '', client.telegram ? `@${client.telegram}` : '']
    .filter(Boolean)
    .join(' · ');
}

export function ClientsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { services } = useApp();
  const [query, setQuery] = useState('');
  const { data, loading } = useScreenData(() => services.store.listClients(), []);
  const clients = filterClients(data ?? [], query);

  return (
    <Screen
      testID="clients-screen"
      footer={
        <View style={{ padding: 12 }}>
          <Button title="+ Добавить клиента" testID="add-client" onPress={() => navigation.navigate('AddClient')} />
        </View>
      }
    >
      <Field label="Поиск" value={query} onChangeText={setQuery} placeholder="Имя, телефон или @username" />
      {!loading && !clients.length ? <Hint>{query ? 'Никого не найдено.' : 'Клиентов пока нет.'}</Hint> : null}
      {!loading && !query && !clients.length ? (
        <Button
          variant="secondary"
          title="Перенести список клиентов"
          testID="clients-import"
          onPress={() => navigation.navigate('Import', { section: 'list' })}
        />
      ) : null}
      {clients.map((client) => (
        <Card key={client.id} onPress={() => navigation.navigate('Client', { clientId: client.id })}>
          <SectionTitle>{client.name}</SectionTitle>
          {contactLine(client) ? <Body>{contactLine(client)}</Body> : null}
        </Card>
      ))}
    </Screen>
  );
}
