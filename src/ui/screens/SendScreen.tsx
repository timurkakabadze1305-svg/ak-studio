/** Предпросмотр сообщения и выбор канала. Отправляет и отмечает «Отправлено» только мастер. */
import React, { useEffect, useRef, useState } from 'react';

import { buildChannelAction, channelProblem, CHANNELS } from '../../domain/channels';
import { formatDateWithWeekday, formatTime } from '../../domain/dates';
import type { ChannelId, MessageType } from '../../domain/types';
import { errorMessage, UserError } from '../../services/errors';
import type { ComposedMessage } from '../../services/messages';
import { Badge, Banner, Body, Button, Field, Hint, Screen, SectionTitle, Segmented } from '../components';
import { useAction, useApp, useScreenData } from '../context';
import type { ScreenProps } from '../navigation';

export function SendScreen({ route }: ScreenProps<'Send'>) {
  const { eventKey: key, clientId } = route.params;
  const { services, settings, refresh } = useApp();
  const { busy, run } = useAction();
  const [type, setType] = useState<MessageType>(route.params.type);
  const [text, setText] = useState('');
  const [edited, setEdited] = useState(false);
  const [opened, setOpened] = useState(false);
  const [markedMessage, setMarkedMessage] = useState(false);

  // Уведомление может открыть уже показанный экран с другой записью.
  useEffect(() => {
    setType(route.params.type);
    setEdited(false);
    setOpened(false);
    setMarkedMessage(false);
  }, [key, clientId, route.params.type]);

  const { data, loading } = useScreenData<{ message: ComposedMessage | null; problem: string }>(async () => {
    try {
      return { message: await services.messages.compose({ eventKey: key, clientId, type }), problem: '' };
    } catch (error) {
      return { message: null, problem: errorMessage(error) };
    }
  }, [key, clientId, type, settings.template]);

  const message = data?.message ?? null;
  const fresh = message?.text ?? '';
  const editedRef = useRef(edited);
  editedRef.current = edited;
  useEffect(() => {
    if (!editedRef.current) setText(fresh);
  }, [fresh, edited]);

  if (loading) return <Screen><Hint>Загрузка…</Hint></Screen>;
  if (!message) return <Screen testID="send-problem"><Banner tone="warning" text={data?.problem ?? ''} /></Screen>;

  const { client, item } = message;
  const preferredChannel = item?.appointment?.reminderChannel ?? settings.defaultChannel;
  const channels = CHANNELS.filter((c) => settings.channels[c.id]).sort(
    (a, b) => Number(b.id === preferredChannel) - Number(a.id === preferredChannel),
  );

  const send = (channel: ChannelId) =>
    run(async () => {
      if (!text.trim()) throw new UserError('Текст сообщения пуст.');
      await services.messenger.open(buildChannelAction(channel, client, text));
      setOpened(true);
    });

  return (
    <Screen testID="send-screen">
      <SectionTitle>{client.name}</SectionTitle>
      {item ? (
        <>
          <Body>
            {formatDateWithWeekday(item.event.start, services.now())}, {formatTime(item.event.start)}
          </Body>
          <Segmented
            options={[
              { id: 'client_reminder', title: 'Напоминание' },
              { id: 'message', title: 'Короткое' },
            ]}
            value={type}
            onChange={(next) => {
              setType(next);
              setEdited(false);
              setOpened(false);
              setMarkedMessage(false);
            }}
          />
        </>
      ) : null}
      {item?.sent ? <Badge tone="success" text="Напоминание уже отмечено отправленным" /> : null}

      <Field
        label="Предпросмотр (можно поправить для этого клиента)"
        testID="message-text"
        value={text}
        multiline
        onChangeText={(value) => {
          setText(value);
          setEdited(true);
        }}
      />
      {edited && text !== fresh ? (
        <Button compact variant="secondary" title="Вернуть текст по шаблону" onPress={() => setEdited(false)} />
      ) : null}

      <SectionTitle>Написать</SectionTitle>
      {channels.map((c) => {
        const problem = channelProblem(c.id, client);
        const baseLabel =
          c.id === 'telegram' && !client.telegram ? 'Telegram (через «Поделиться»)' : c.title;
        const label = c.id === preferredChannel ? `${baseLabel} ★` : baseLabel;
        return (
          <Button
            key={c.id}
            testID={`channel-${c.id}`}
            title={problem ? `${label} — ${problem.toLowerCase()}` : label}
            disabled={busy || problem !== null}
            onPress={() => send(c.id)}
          />
        );
      })}
      {!channels.length ? <Hint>Все каналы выключены в настройках.</Hint> : null}
      <Hint>
        В браузере/PWA автоматическая рассылка невозможна: кнопка откроет SMS, Telegram или WhatsApp с готовым текстом,
        а «Отправить» нажимаете вы. Если текст не подставился в Telegram или Viber — вставьте его из буфера обмена.
      </Hint>

      {item?.appointment ? (
        <>
          {opened ? <Banner text="Отправили сообщение? Отметьте это." /> : null}
          {markedMessage && type === 'message' ? (
            <Banner tone="success" text="Отметка об отправке сохранена." />
          ) : null}
          <Button
            testID="mark-sent"
            variant="secondary"
            title={
              item.sent && type === 'client_reminder' ? 'Снять отметку «Отправлено»' : 'Отметить «Отправлено»'
            }
            disabled={busy}
            onPress={() =>
              run(async () => {
                await services.appointments.mark(item.key, type, !(item.sent && type === 'client_reminder'));
                setOpened(false);
                setMarkedMessage(type === 'message');
                await refresh();
              })
            }
          />
        </>
      ) : null}
    </Screen>
  );
}
