import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React from 'react';
import { View } from 'react-native';

import { formatDuration } from '../../domain/dates';
import { formatPrice } from '../../domain/template';
import { Body, Button, Card, Hint, Screen, SectionTitle } from '../components';
import { useApp, useScreenData } from '../context';
import type { RootStackParamList } from '../navigation';

export function ServicesScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { services, settings } = useApp();
  const { data, loading } = useScreenData(() => services.store.listServices(), []);
  const active = (data ?? []).filter((s) => !s.archived);

  return (
    <Screen
      testID="services-screen"
      footer={
        <View style={{ padding: 12 }}>
          <Button title="+ Добавить услугу" testID="add-service" onPress={() => navigation.navigate('ServiceEdit')} />
        </View>
      }
    >
      {!loading && !active.length ? <Hint>Добавьте услуги: название и длительность нужны для записи.</Hint> : null}
      {active.map((s) => (
        <Card key={s.id} onPress={() => navigation.navigate('ServiceEdit', { serviceId: s.id })}>
          <SectionTitle>{s.name}</SectionTitle>
          <Body>
            {formatDuration(s.durationMin)}
            {s.price === null ? '' : ` · ${formatPrice(s.price, s.currency ?? settings.currency)}`}
          </Body>
          {s.preparation ? <Hint>Подготовка: {s.preparation}</Hint> : null}
        </Card>
      ))}
    </Screen>
  );
}
