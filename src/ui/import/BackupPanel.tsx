/** Резервная копия: сохранить одним нажатием и восстановить из файла. */
import React, { useState } from 'react';

import { formatDate, formatTime, plural } from '../../domain/dates';
import { summarizeBackup, type BackupSummary } from '../../services/backup';
import { Banner, Body, Button, Card, Hint, Row, SectionTitle } from '../components';
import { useAction, useApp } from '../context';

const clientsWord = (n: number) => `${n} ${plural(n, 'клиент', 'клиента', 'клиентов')}`;
const visitsWord = (n: number) => `${n} ${plural(n, 'запись', 'записи', 'записей')}`;
const when = (date: Date) =>
  Number.isNaN(date.getTime()) ? 'без даты' : `${formatDate(date)} ${date.getFullYear()}, ${formatTime(date)}`;

export function BackupPanel() {
  const { services, settings, refresh } = useApp();
  const { busy, run } = useAction();
  const [pending, setPending] = useState<{ content: string; summary: BackupSummary } | null>(null);
  const [done, setDone] = useState('');

  const save = () =>
    run(async () => {
      setDone('');
      const file = await services.backup.export();
      if ((await services.files.saveText(file.name, file.content, 'application/json')) === 'cancelled') return;
      await services.backup.markSaved();
      setDone(`Копия сохранена: ${file.name} (${clientsWord(file.clients)}, ${visitsWord(file.appointments)}).`);
      await refresh();
    });

  const choose = () =>
    run(async () => {
      const file = await services.files.pickText('backup');
      if (!file) return;
      setDone('');
      setPending({ content: file.text, summary: summarizeBackup(file.text) });
    });

  const restore = () =>
    run(async () => {
      if (!pending) return;
      const result = await services.backup.restore(pending.content);
      setPending(null);
      setDone(
        `Восстановлено: клиентов — ${result.clientsAdded}, записей — ${result.appointmentsAdded}.` +
          (result.settingsRestored ? ' Настройки взяты из копии.' : '') +
          (result.lost ? ` Не удалось восстановить записей без даты: ${result.lost}.` : ''),
      );
      await refresh();
    });

  return (
    <Card testID="backup-panel">
      <SectionTitle>Резервная копия</SectionTitle>
      <Button title="Сохранить копию" testID="backup-export" disabled={busy} onPress={save} />
      <Button variant="secondary" title="Восстановить из копии" testID="backup-import" disabled={busy} onPress={choose} />
      <Hint>
        {settings.lastBackupAt
          ? `Последняя копия: ${when(new Date(settings.lastBackupAt))}.`
          : 'Копия ещё не сохранялась.'}
      </Hint>
      <Hint>
        Один файл JSON с клиентами, услугами, записями и настройками. В нём телефоны клиентов — храните его там, куда нет
        доступа посторонним.
      </Hint>
      {pending ? (
        <>
          <Body testID="backup-summary">
            {`Копия от ${when(pending.summary.createdAt)}: ${clientsWord(pending.summary.clients)}, ${visitsWord(pending.summary.appointments)}.`}
          </Body>
          {pending.summary.broken ? <Hint>{`Повреждённых строк будет пропущено: ${pending.summary.broken}.`}</Hint> : null}
          <Hint>Недостающее добавится, имеющееся не удалится и не перезапишется.</Hint>
          <Row>
            <Button compact title="Восстановить" testID="backup-restore-confirm" disabled={busy} onPress={restore} />
            <Button compact variant="secondary" title="Отмена" onPress={() => setPending(null)} />
          </Row>
        </>
      ) : null}
      {done ? <Banner tone="success" testID="backup-result" text={done} /> : null}
    </Card>
  );
}
