/** Перенос из календаря: ссылка, файл .ics или вставленный текст → предпросмотр → «Добавить». */
import React, { useEffect, useState } from 'react';

import { plural } from '../../domain/dates';
import type { EventReason } from '../../domain/eventClassifier';
import { looksLikeCalendar } from '../../domain/ics';
import { parseClientList } from '../../domain/listParser';
import { errorMessage, LinkBlockedError, UserError } from '../../services/errors';
import {
  DEFAULT_CHOICES, normalizeCalendarUrl, readCalendar, type CalendarChoices, type CalendarPreview, type CalendarSource,
  type ImportGroup,
} from '../../services/importer';
import { Banner, Body, Button, Card, Field, Hint, Row, SectionTitle, ToggleRow } from '../components';
import { useAction, useApp } from '../context';
import { showError } from '../dialogs';

const SHOWN = 20;

/** Почему приложение сомневается: короткая пометка рядом с событием. */
const DOUBTS: Partial<Record<EventReason, string>> = {
  unknown_name: 'незнакомое имя',
  service_only: 'есть услуга, но нет имени',
  cancelled_title: 'похоже на отмену',
  personal: 'похоже на личное дело',
  all_day: 'на весь день',
};

/** Ссылку, файл или вставленный текст прочитать не удалось: что случилось и что делать. */
interface Failure {
  title: string;
  text: string;
  /** Ссылка, которую можно открыть и скачать файлом; пусто — скачивать нечего. */
  download: string;
}

function groupLabel(g: ImportGroup): string {
  const partly = g.selectedCount > 0 && g.selectedCount < g.count ? `, перенесётся ${g.selectedCount}` : '';
  const count = g.count > 1 ? ` (×${g.count}${partly})` : '';
  const doubt = g.kind === 'unsure' ? DOUBTS[g.reason] : undefined;
  return `${g.title}${count}${doubt ? ` — ${doubt}` : ''}`;
}

function GroupList({
  title, groups, onToggle, open,
}: {
  title: string;
  groups: ImportGroup[];
  onToggle: (key: string, value: boolean) => void;
  /** Раскрыт сразу: здесь приложение сомневается и просит проверить. */
  open?: boolean;
}) {
  const [expanded, setExpanded] = useState(Boolean(open));
  const [limit, setLimit] = useState(SHOWN);
  if (!groups.length) return null;
  const events = groups.reduce((sum, g) => sum + g.count, 0);
  return (
    <Card>
      <SectionTitle>{`${title} (${events})`}</SectionTitle>
      {!expanded ? (
        <Button compact variant="secondary" title="Показать и изменить" testID={`show-${title}`} onPress={() => setExpanded(true)} />
      ) : (
        <>
          {groups.slice(0, limit).map((g) => (
            <ToggleRow
              key={g.key}
              testID={`group-${g.key}`}
              label={groupLabel(g)}
              value={g.selected}
              onChange={(value) => onToggle(g.key, value)}
            />
          ))}
          {groups.length > limit ? (
            <Button compact variant="secondary" title={`Ещё ${groups.length - limit}`} onPress={() => setLimit(limit + 100)} />
          ) : null}
        </>
      )}
    </Card>
  );
}

export function CalendarImport({
  initialText = '', onOpenList,
}: {
  /** Календарь, вставленный на вкладке «Список». */
  initialText?: string;
  /** Вставленный текст оказался списком клиентов. */
  onOpenList?: (text: string) => void;
}) {
  const { services, settings, version, refresh } = useApp();
  const { busy, run } = useAction();
  const [url, setUrl] = useState('');
  const [source, setSource] = useState<CalendarSource | null>(null);
  const [choices, setChoices] = useState<CalendarChoices>(DEFAULT_CHOICES);
  const [preview, setPreview] = useState<CalendarPreview | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [isList, setIsList] = useState(false);
  const [done, setDone] = useState('');

  useEffect(() => {
    if (!source) return undefined;
    let active = true;
    services.importer
      .previewCalendar(source, choices)
      .then((result) => {
        if (active) setPreview(result);
      })
      .catch((error: unknown) => {
        if (active) showError(error);
      });
    return () => {
      active = false;
    };
  }, [source, choices, version]);

  const reset = () => {
    setFailure(null);
    setIsList(false);
    setDone('');
    setPreview(null);
    setSource(null);
  };

  const show = (text: string) => {
    const next = readCalendar(text, services.now());
    reset();
    setPasting(false);
    setPasted('');
    setChoices(DEFAULT_CHOICES);
    setSource(next);
  };

  /** Ошибка показывается прямо под кнопками, вместе с другими способами загрузки. */
  const fail = (title: string, error: unknown, download = '') => {
    reset();
    setFailure({ title, text: errorMessage(error), download });
  };

  useEffect(() => {
    if (!initialText) return;
    try {
      show(initialText);
    } catch (error) {
      setPasted(initialText);
      fail('Календарь не прочитался', error);
    }
  }, [initialText]);

  const load = () =>
    run(async () => {
      reset();
      let address = '';
      try {
        address = normalizeCalendarUrl(url);
        show(await services.files.fetchText(address));
      } catch (error) {
        fail('Ссылку прочитать не получилось', error, error instanceof LinkBlockedError ? address : '');
      }
    });

  const choose = () =>
    run(async () => {
      try {
        const file = await services.files.pickText('calendar');
        if (file) show(file.text);
      } catch (error) {
        fail('Файл не прочитался', error);
      }
    });

  const readPasted = (text: string) => {
    setIsList(false);
    if (/^\s*(?:webcals?|https?):\/\/\S+\s*$/i.test(text)) {
      setUrl(text.trim());
      setPasted('');
      fail('Это ссылка, а не содержимое файла', new UserError('Ссылка перенесена в поле выше: нажмите «Загрузить по ссылке».'));
      return;
    }
    if (!looksLikeCalendar(text) && parseClientList(text, settings.countryCode).clients.length) {
      reset();
      setIsList(true);
      return;
    }
    try {
      show(text);
    } catch (error) {
      fail('Вставленный текст не прочитался', error);
    }
  };

  const fromClipboard = () =>
    run(async () => {
      const text = await services.clipboard.read();
      if (!text.trim()) return;
      setPasted(text);
      readPasted(text);
    });

  const toggle = (key: string, value: boolean) => setChoices((c) => ({ ...c, include: { ...c.include, [key]: value } }));

  const confirm = () =>
    run(async () => {
      if (!source) return;
      const { counts } = await services.importer.importCalendar(source, choices);
      const parts = [
        `новых записей — ${counts.appointmentsNew + counts.linked}`,
        `новых клиентов — ${counts.clientsNew}`,
        counts.updated ? `перенесено — ${counts.updated}` : '',
        counts.cancelled ? `отменено — ${counts.cancelled}` : '',
      ].filter(Boolean);
      setDone(`Готово: ${parts.join(', ')}.`);
      setSource(null);
      setPreview(null);
      await refresh();
    });

  const counts = preview?.counts;
  const toAdd = counts ? counts.appointmentsNew + counts.linked : 0;
  const changes = counts ? toAdd + counts.updated + counts.cancelled : 0;
  // Группы держатся там, куда попали по решению приложения: переключатель не «уезжает» из-под пальца.
  const group = (kind: ImportGroup['kind']) => preview?.groups.filter((g) => g.kind === kind) ?? [];
  const blank = (g: ImportGroup) => g.reason === 'empty' || g.reason === 'service';
  /** Другие способы загрузки раскрываются сами, если что-то не прочиталось. */
  const showPaste = pasting || failure !== null || isList;

  return (
    <>
      <Card>
        <SectionTitle>Календарь по ссылке</SectionTitle>
        <Field
          label="Ссылка webcal:// или https://…ics"
          testID="import-url"
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="webcal://…"
        />
        <Button title="Загрузить по ссылке" testID="import-url-load" disabled={busy || !url.trim()} onPress={load} />
        {showPaste ? null : (
          <>
            <Button variant="secondary" title="Выбрать файл .ics" testID="import-ics-file" disabled={busy} onPress={choose} />
            <Button variant="secondary" title="Вставить данные" testID="import-paste-open" onPress={() => setPasting(true)} />
            <Hint>
              Google Календарь: настройки календаря → «Интеграция» → «Закрытый адрес в формате iCal». iPhone:
              «Календари» → ⓘ → «Общий календарь» → скопировать ссылку.
            </Hint>
            <Hint>Это разовый перенос. Повторная загрузка добавит только новое и не создаст дублей.</Hint>
          </>
        )}
      </Card>

      {showPaste ? (
        <Card testID={failure ? 'import-blocked' : 'import-paste-card'}>
          {failure ? (
            <>
              <SectionTitle>{failure.title}</SectionTitle>
              <Banner tone="warning" testID="import-failure" text={failure.text} />
              <Body>Загрузите файл .ics или вставьте данные:</Body>
            </>
          ) : null}
          {failure?.download ? (
            <Button
              variant="secondary"
              title="Скачать файл по ссылке"
              testID="import-open-link"
              onPress={() => run(() => services.files.openLink(failure.download))}
            />
          ) : null}
          <Button title="Выбрать файл .ics" testID="import-blocked-file" disabled={busy} onPress={choose} />
          <Field
            label="или вставьте содержимое файла .ics (можно часть событий)"
            testID="import-paste-text"
            value={pasted}
            onChangeText={(value: string) => {
              setPasted(value);
              setIsList(false);
            }}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Сюда вставьте текст, который начинается с BEGIN:VCALENDAR или BEGIN:VEVENT"
            style={{ maxHeight: 200 }}
          />
          <Row>
            <Button compact variant="secondary" title="Из буфера" testID="import-paste-clipboard" disabled={busy} onPress={fromClipboard} />
            <Button
              compact
              title="Разобрать"
              testID="import-paste-run"
              disabled={busy || !pasted.trim()}
              onPress={() => readPasted(pasted)}
            />
          </Row>
          {isList ? (
            <Banner
              tone="info"
              testID="import-paste-list"
              text="Это не календарь, а похоже на список клиентов. Записи из него не создаются, но клиентов добавить можно."
              action={onOpenList ? 'Открыть как список' : undefined}
              onAction={onOpenList ? () => onOpenList(pasted) : undefined}
            />
          ) : null}
          <Hint>Нет файла? Вставьте список клиентов на вкладке «Список».</Hint>
        </Card>
      ) : null}

      {done ? <Banner tone="success" testID="import-result" text={done} /> : null}
      {source && !preview ? <Hint>Разбираю календарь…</Hint> : null}

      {source && preview && counts ? (
        <>
          <Card testID="calendar-preview">
            <SectionTitle>{source.name ? `Найдено в «${source.name}»` : 'Найдено'}</SectionTitle>
            <Body testID="preview-appointments">{`Будет добавлено записей: ${toAdd}`}</Body>
            <Body testID="preview-clients">{`Клиентов: новых ${counts.clientsNew}, уже есть ${counts.clientsExisting}`}</Body>
            {counts.linked ? <Hint>{`Из них уже в календаре телефона (без копий): ${counts.linked}`}</Hint> : null}
            {counts.existing ? <Hint>{`Уже перенесены раньше: ${counts.existing}`}</Hint> : null}
            {counts.updated ? <Hint>{`Изменилось время в источнике: ${counts.updated}`}</Hint> : null}
            {counts.cancelled ? <Hint>{`Отменены в источнике: ${counts.cancelled}`}</Hint> : null}
            <Hint>{`Всего событий: ${preview.total}, не переносятся: ${counts.skipped}`}</Hint>
            {source.occurrences.length ? null : (
              <Banner tone="warning" text="Здесь нет событий за последние 2 года и следующие 400 дней." />
            )}
            {preview.broken ? (
              <Banner
                tone="warning"
                testID="preview-broken"
                text={`Не прочитано событий: ${preview.broken} (оборваны или без даты начала).`}
              />
            ) : null}
            {preview.sharedPhones.length ? (
              <Banner
                tone="warning"
                testID="preview-shared-phones"
                text={`Номер ${preview.sharedPhones.join(', ')} стоит в описаниях у разных людей — похоже, это ваш номер или салона. Клиентам он не присвоен.`}
              />
            ) : null}
            <ToggleRow
              label="Переносить прошедшие записи"
              testID="import-past"
              value={choices.includePast}
              onChange={(includePast) => setChoices((c) => ({ ...c, includePast }))}
            />
          </Card>

          {preview.similar.length ? (
            <Card>
              <SectionTitle>Похожи на имеющихся клиентов</SectionTitle>
              {preview.similar.slice(0, SHOWN).map((s) => (
                <Body key={s.name}>{`${s.name} → ${s.clientName}`}</Body>
              ))}
              {preview.similar.length > SHOWN ? <Hint>{`И ещё ${preview.similar.length - SHOWN}.`}</Hint> : null}
              <ToggleRow
                label="Это те же люди"
                testID="import-similar"
                value={choices.linkSimilar}
                onChange={(linkSimilar) => setChoices((c) => ({ ...c, linkSimilar }))}
              />
              <Hint>Если выключено, для них появятся отдельные карточки без телефона.</Hint>
            </Card>
          ) : null}

          <GroupList title="Проверьте, это клиенты?" groups={group('unsure')} onToggle={toggle} open />
          <GroupList title="Записи клиентов" groups={group('client')} onToggle={toggle} />
          <GroupList title="Личные дела (пропускаются)" groups={group('skip').filter((g) => !blank(g))} onToggle={toggle} />
          <GroupList title="Пустые и служебные (пропускаются)" groups={group('skip').filter(blank)} onToggle={toggle} />

          <Button
            title={changes && !toAdd ? 'Применить изменения' : `Добавить ${toAdd} ${plural(toAdd, 'запись', 'записи', 'записей')}`}
            testID="import-calendar-confirm"
            disabled={busy || !changes}
            onPress={confirm}
          />
          {busy ? <Hint>Добавляю, не закрывайте приложение…</Hint> : null}
        </>
      ) : null}
    </>
  );
}
