/** Перенос списка: вставить кусок текста → увидеть, сколько клиентов найдено → «Добавить». */
import React, { useMemo, useState } from 'react';

import { plural } from '../../domain/dates';
import { looksLikeCalendar } from '../../domain/ics';
import { parseClientList } from '../../domain/listParser';
import { formatPhone, hasUnreadNumber } from '../../domain/phone';
import { Banner, Body, Button, Card, Field, Hint, Row, SectionTitle } from '../components';
import { useAction, useApp, useScreenData } from '../context';

const SHOWN = 8;
const PROBLEMS_SHOWN = 30;
const STATE = { new: 'новый', update: 'дополнится', exists: 'уже есть' } as const;

/** Первые строки перечня и многоточие, если их больше. */
const firstLines = (lines: string[]) =>
  `${lines.slice(0, PROBLEMS_SHOWN).join('\n')}${lines.length > PROBLEMS_SHOWN ? '\n…' : ''}`;

export function ListImport({
  initialText = '', onOpenCalendar,
}: {
  /** Список, вставленный на вкладке «Календарь». */
  initialText?: string;
  /** Вставленный текст оказался календарём. */
  onOpenCalendar?: (text: string) => void;
}) {
  const { services, settings, refresh } = useApp();
  const { busy, run } = useAction();
  const [text, setText] = useState(initialText);
  const [done, setDone] = useState('');
  const [all, setAll] = useState(false);
  const { data: clients } = useScreenData(() => services.store.listClients(), []);

  // Файл календаря здесь разобрался бы в мусор — для него есть своя вкладка.
  const isCalendar = looksLikeCalendar(text);
  const parsed = useMemo(() => parseClientList(text, settings.countryCode), [text, settings.countryCode]);
  const preview = useMemo(
    () => (clients && text.trim() && !isCalendar ? services.importer.planList(parsed, clients) : null),
    [parsed, clients],
  );

  const change = (value: string) => {
    setText(value);
    setDone('');
  };
  /** Новый кусок дописывается к уже вставленному: список можно собирать по частям. */
  const append = (value: string) => change(text.trim() ? `${text.replace(/\s+$/, '')}\n\n${value}` : value);

  const paste = () =>
    run(async () => {
      const value = await services.clipboard.read();
      if (value.trim()) append(value);
    });

  const choose = () =>
    run(async () => {
      const file = await services.files.pickText('list');
      // Файл разбирается отдельно от набранного: у таблицы должна быть своя строка заголовков.
      if (file) change(file.text);
    });

  const confirm = () =>
    run(async () => {
      const result = await services.importer.importList(text);
      setText('');
      setDone(
        `Готово: добавлено ${result.fresh}, дополнено ${result.updated}.` +
          (result.skipped.length ? ` Не разобрано строк: ${result.skipped.length}.` : ''),
      );
      await refresh();
    });

  const changes = preview ? preview.fresh + preview.updated : 0;
  const shown = preview ? (all ? preview.items : preview.items.slice(0, SHOWN)) : [];
  const problems = (preview?.skipped ?? []).map((line) =>
    hasUnreadNumber(line, settings.countryCode) ? `${line} — номер неполный или с лишней цифрой` : line,
  );
  const shared = (preview?.shared ?? []).map((s) => `${s.kept} и ${s.other}: ${s.contact}`);

  return (
    <>
      <Card>
        <SectionTitle>Список клиентов</SectionTitle>
        <Field
          label="Вставьте текст целиком"
          testID="import-text"
          value={text}
          onChangeText={change}
          multiline
          autoCorrect={false}
          placeholder={'Анна Петрова +7 912 345-67-89\nМария, 8 999 000-11-22, @maria\nОльга 89990002233 маникюр'}
        />
        <Row>
          <Button compact variant="secondary" title="Из буфера" testID="import-paste" disabled={busy} onPress={paste} />
          <Button compact variant="secondary" title="Выбрать файл" testID="import-list-file" disabled={busy} onPress={choose} />
          {text ? <Button compact variant="secondary" title="Очистить" onPress={() => change('')} /> : null}
        </Row>
        <Hint>Подходит заметка по строке на клиента, таблица из Excel или Google Таблиц, файл .csv и контакты .vcf.</Hint>
      </Card>

      {done ? <Banner tone="success" testID="import-result" text={done} /> : null}
      {isCalendar ? (
        <Banner
          tone="warning"
          testID="list-is-calendar"
          text="Это календарь (.ics): его разбирает вкладка «Календарь»."
          action={onOpenCalendar ? 'Открыть как календарь' : undefined}
          onAction={onOpenCalendar ? () => onOpenCalendar(text) : undefined}
        />
      ) : null}

      {preview ? (
        <Card testID="list-preview">
          <SectionTitle>{`Найдено клиентов: ${preview.items.length}`}</SectionTitle>
          <Body testID="list-counts">{`Новых ${preview.fresh}, дополнятся ${preview.updated}, уже есть ${preview.existing}`}</Body>
          {preview.withoutPhone ? <Hint>{`Без телефона: ${preview.withoutPhone}`}</Hint> : null}
          {preview.merged ? <Hint>{`Повторы объединены: ${preview.merged}`}</Hint> : null}
          {shown.map(({ client, state }) => (
            <Body key={client.id}>
              {[client.name, client.phone && client.name !== formatPhone(client.phone) ? formatPhone(client.phone) : '',
                client.telegram ? `@${client.telegram}` : '', STATE[state]]
                .filter(Boolean)
                .join(' · ')}
            </Body>
          ))}
          {preview.items.length > shown.length ? (
            <Button compact variant="secondary" title={`Показать всех (${preview.items.length})`} onPress={() => setAll(true)} />
          ) : null}
          {shared.length ? (
            <Banner
              tone="warning"
              testID="list-shared"
              text={`Один контакт у разных имён — будет одна карточка, второе имя в заметках. Проверьте:\n${firstLines(shared)}`}
            />
          ) : null}
          {problems.length ? (
            <Banner
              tone="warning"
              testID="list-skipped"
              text={`Не разобрано строк: ${problems.length}. Исправьте их в тексте, если это клиенты:\n${firstLines(problems)}`}
            />
          ) : null}
        </Card>
      ) : null}

      {preview ? (
        <Button
          title={`Добавить ${changes} ${plural(changes, 'клиента', 'клиентов', 'клиентов')}`}
          testID="import-text-confirm"
          disabled={busy || !changes}
          onPress={confirm}
        />
      ) : null}
    </>
  );
}
