/** Перенос данных: календарь, список клиентов и резервная копия. */
import React, { useEffect, useState } from 'react';

import { Screen, Segmented } from '../components';
import { BackupPanel } from '../import/BackupPanel';
import { CalendarImport } from '../import/CalendarImport';
import { ListImport } from '../import/ListImport';
import type { ImportSection, ScreenProps } from '../navigation';

export function ImportScreen({ route }: ScreenProps<'Import'>) {
  const requested = route.params?.section ?? 'calendar';
  const [section, setSection] = useState<ImportSection>(requested);
  /** Текст, вставленный «не на той» вкладке: переносится вместе с переходом. */
  const [carried, setCarried] = useState('');

  useEffect(() => setSection(requested), [requested]);

  const open = (next: ImportSection, text = '') => {
    setCarried(text);
    setSection(next);
  };

  return (
    <Screen testID="import-screen">
      <Segmented
        options={[
          { id: 'calendar', title: 'Календарь' },
          { id: 'list', title: 'Список' },
          { id: 'backup', title: 'Копия' },
        ]}
        value={section}
        onChange={(next) => open(next)}
      />
      {section === 'calendar' ? (
        <CalendarImport initialText={carried} onOpenList={(text) => open('list', text)} />
      ) : section === 'list' ? (
        <ListImport initialText={carried} onOpenCalendar={(text) => open('calendar', text)} />
      ) : (
        <BackupPanel />
      )}
    </Screen>
  );
}
