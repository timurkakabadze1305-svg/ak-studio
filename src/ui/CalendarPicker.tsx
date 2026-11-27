import React from 'react';
import { View } from 'react-native';

import type { CalendarInfo } from '../domain/types';
import { Badge, Banner, Body, Card, Hint, Row } from './components';
import { colors } from './theme';

export function CalendarPicker({
  calendars, selected, onSelect,
}: {
  calendars: CalendarInfo[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  // Календари Google — первыми: в них и должны храниться записи.
  const writable = calendars
    .filter((c) => c.writable)
    .sort((a, b) => Number(b.isGoogle) - Number(a.isGoogle) || a.title.localeCompare(b.title, 'ru'));
  if (!writable.length) {
    return (
      <Banner
        tone="warning"
        text={
          'Нет календарей для записи. Добавьте аккаунт Google в настройках телефона и включите для него ' +
          'синхронизацию календаря, затем вернитесь в приложение.'
        }
      />
    );
  }
  return (
    <View style={{ gap: 8 }}>
      {writable.map((c) => (
        <Card key={c.id} testID={`calendar-${c.id}`} onPress={() => onSelect(c.id)}>
          <Row>
            <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: c.color || colors.primary }} />
            <Body>
              {selected === c.id ? '● ' : '○ '}
              {c.title}
            </Body>
            {c.isGoogle ? <Badge text="Google" /> : null}
            {selected === c.id ? <Badge tone="success" text="Выбран" /> : null}
          </Row>
          {c.account ? <Hint>{c.account}</Hint> : null}
          {!c.visible ? (
            <Hint>Скрыт в приложении «Календарь»: включите его показ, иначе записи не будут видны.</Hint>
          ) : null}
        </Card>
      ))}
    </View>
  );
}
