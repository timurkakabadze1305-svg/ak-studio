/** Вход в перенос данных: два сценария в одно нажатие. */
import React from 'react';

import { Button, Card, Hint, SectionTitle } from '../components';
import type { ImportSection } from '../navigation';

export function TransferCard({
  onOpen, disabled = false, withRestore = false,
}: {
  onOpen: (section: ImportSection) => void;
  disabled?: boolean;
  withRestore?: boolean;
}) {
  return (
    <Card testID="transfer-card">
      <SectionTitle>Перенести клиентов и записи</SectionTitle>
      <Hint>Сразу всех, без ввода по одному.</Hint>
      <Button title="Календарь по ссылке" testID="transfer-calendar" disabled={disabled} onPress={() => onOpen('calendar')} />
      <Button
        variant="secondary"
        title="Вставить список клиентов"
        testID="transfer-list"
        disabled={disabled}
        onPress={() => onOpen('list')}
      />
      {withRestore ? (
        <Button
          variant="secondary"
          title="Восстановить из копии"
          testID="transfer-backup"
          disabled={disabled}
          onPress={() => onOpen('backup')}
        />
      ) : null}
    </Card>
  );
}
