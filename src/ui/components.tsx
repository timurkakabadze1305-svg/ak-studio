/** Общие элементы интерфейса: одинаково выглядят на Android и iOS. */
import React, { useContext, useEffect, useState, type ReactNode } from 'react';
import {
  KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text,
  TextInput, View, type TextInputProps,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { addDays, isSameDay, MONTHS_NOMINATIVE, startOfWeek, WEEKDAYS_SHORT } from '../domain/dates';
import { colors, space } from './theme';

function useWebKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const update = () => {
      const keyboard = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      setInset(keyboard > 80 ? keyboard : 0);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return inset;
}

export function Screen({
  children, footer, onRefresh, testID,
}: {
  children: ReactNode;
  footer?: ReactNode;
  onRefresh?: () => Promise<unknown>;
  testID?: string;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const webKeyboard = useWebKeyboardInset();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh?.();
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <KeyboardAvoidingView
      style={[styles.screen, webKeyboard > 0 ? { paddingBottom: webKeyboard } : null]}
      behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      testID={testID}
    >
      <ScrollView
        contentContainerStyle={[styles.content, footer ? styles.contentWithFooter : null]}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} /> : undefined}
      >
        {children}
      </ScrollView>
      {footer ? (
        <View
          testID="screen-footer"
          style={[styles.footerBar, { paddingBottom: Math.max(insets.bottom, space.xs) }]}
        >
          {footer}
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

export type ButtonVariant = 'primary' | 'secondary' | 'danger';

export function Button({
  title, onPress, variant = 'primary', disabled = false, testID, compact = false,
}: {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  testID?: string;
  compact?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        compact && styles.buttonCompact,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'danger' && styles.buttonDanger,
        (pressed || disabled) && styles.dimmed,
      ]}
    >
      <Text
        style={[
          styles.buttonText,
          variant === 'secondary' && { color: colors.primary },
          variant === 'danger' && { color: colors.danger },
        ]}
      >
        {title}
      </Text>
    </Pressable>
  );
}

export function Chip({
  label, selected = false, onPress, testID, note, faded = false,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  testID?: string;
  note?: string;
  faded?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      testID={testID}
      style={[styles.chip, note ? styles.chipNoted : null, selected && styles.chipSelected, faded && styles.dimmed]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
      {note ? <Text style={[styles.chipNote, selected && styles.chipTextSelected]}>{note}</Text> : null}
    </Pressable>
  );
}

export function Chips({ children }: { children: ReactNode }) {
  return <View style={styles.chips}>{children}</View>;
}

export function Segmented<T extends string>({
  options, value, onChange,
}: {
  options: { id: T; title: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <View style={styles.segmented}>
      {options.map((o) => (
        <Pressable
          key={o.id}
          accessibilityRole="button"
          accessibilityState={{ selected: o.id === value }}
          onPress={() => onChange(o.id)}
          testID={`segment-${o.id}`}
          style={[styles.segment, o.id === value && styles.segmentSelected]}
        >
          <Text style={[styles.chipText, o.id === value && styles.chipTextSelected]}>{o.title}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Field({ label, hint, style, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        {...props}
        style={[styles.input, props.multiline && styles.inputMultiline, style]}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Card({ children, onPress, testID }: { children: ReactNode; onPress?: () => void; testID?: string }) {
  if (!onPress) {
    return (
      <View style={styles.card} testID={testID}>
        {children}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.card, pressed && styles.dimmed]}
    >
      {children}
    </Pressable>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={styles.sectionTitle}>{children}</Text>;
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={styles.title}>{children}</Text>;
}

export function Body({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <Text style={styles.body} testID={testID}>
      {children}
    </Text>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <Text style={styles.hint}>{children}</Text>;
}

export function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

export type Tone = 'info' | 'warning' | 'danger' | 'success';

const TONES: Record<Tone, { background: string; color: string }> = {
  info: { background: colors.primarySoft, color: colors.primary },
  warning: { background: colors.warningSoft, color: colors.warning },
  danger: { background: colors.dangerSoft, color: colors.danger },
  success: { background: colors.successSoft, color: colors.success },
};

export function Banner({
  text, tone = 'info', action, onAction, testID,
}: {
  text: string;
  tone?: Tone;
  action?: string;
  onAction?: () => void;
  testID?: string;
}) {
  return (
    <View style={[styles.banner, { backgroundColor: TONES[tone].background }]} testID={testID}>
      <Text style={[styles.body, { color: TONES[tone].color }]}>{text}</Text>
      {action && onAction ? <Button compact variant="secondary" title={action} onPress={onAction} /> : null}
    </View>
  );
}

export function Badge({ text, tone = 'info' }: { text: string; tone?: Tone }) {
  return (
    <Text style={[styles.badge, { backgroundColor: TONES[tone].background, color: TONES[tone].color }]}>{text}</Text>
  );
}

export function ToggleRow({
  label, value, onChange, testID,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  testID?: string;
}) {
  return (
    <View style={styles.toggle}>
      <Text style={[styles.body, styles.flex]}>{label}</Text>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} testID={testID} />
    </View>
  );
}

/** Месяц с понедельника. */
export function MonthPicker({ value, onChange }: { value: Date; onChange: (day: Date) => void }) {
  const [month, setMonth] = useState(() => new Date(value.getFullYear(), value.getMonth(), 1));
  const first = startOfWeek(month);
  const weeks: Date[][] = [];
  for (let week = 0; week < 6; week += 1) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(first, week * 7 + i));
    if (week > 3 && days[0]!.getMonth() !== month.getMonth()) break;
    weeks.push(days);
  }
  const shift = (delta: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));
  const today = new Date();
  return (
    <View style={styles.card}>
      <View style={styles.monthHeader}>
        <Button compact variant="secondary" title="‹" testID="month-prev" onPress={() => shift(-1)} />
        <Text style={styles.sectionTitle}>
          {MONTHS_NOMINATIVE[month.getMonth()]} {month.getFullYear()}
        </Text>
        <Button compact variant="secondary" title="›" testID="month-next" onPress={() => shift(1)} />
      </View>
      <View style={styles.week}>
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <Text key={d} style={[styles.dayCell, styles.hint]}>
            {WEEKDAYS_SHORT[d]}
          </Text>
        ))}
      </View>
      {weeks.map((days) => (
        <View key={days[0]!.toISOString()} style={styles.week}>
          {days.map((day) => {
            const selected = isSameDay(day, value);
            return (
              <Pressable
                key={day.toISOString()}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                testID={`day-${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`}
                onPress={() => onChange(day)}
                style={[styles.dayCell, styles.dayButton, selected && styles.chipSelected]}
              >
                <Text
                  style={[
                    styles.body,
                    day.getMonth() !== month.getMonth() && { color: colors.border },
                    isSameDay(day, today) && styles.today,
                    selected && styles.chipTextSelected,
                  ]}
                >
                  {day.getDate()}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.l, gap: space.m, paddingBottom: space.xl * 2 },
  contentWithFooter: { paddingBottom: space.l },
  footerBar: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
  },
  flex: { flex: 1 },
  button: {
    backgroundColor: colors.primary, borderRadius: 12, paddingVertical: 13, paddingHorizontal: space.l,
    alignItems: 'center', justifyContent: 'center', minHeight: 46,
  },
  buttonCompact: { minHeight: 36, paddingVertical: 7, paddingHorizontal: space.m },
  buttonSecondary: { backgroundColor: colors.primarySoft },
  buttonDanger: { backgroundColor: colors.dangerSoft },
  buttonText: { color: '#ffffff', fontSize: 16, fontWeight: '600', textAlign: 'center' },
  dimmed: { opacity: 0.55 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  chip: {
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 18,
    paddingVertical: space.s, paddingHorizontal: space.m, minHeight: 38, justifyContent: 'center',
  },
  chipNoted: { borderColor: colors.warning },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.text, fontSize: 14, textAlign: 'center' },
  chipNote: { color: colors.warning, fontSize: 11, textAlign: 'center' },
  chipTextSelected: { color: '#ffffff', fontWeight: '600' },
  segmented: { flexDirection: 'row', backgroundColor: colors.card, borderRadius: 12, padding: 3 },
  segment: { flex: 1, paddingVertical: space.s, borderRadius: 10, alignItems: 'center' },
  segmentSelected: { backgroundColor: colors.primary },
  field: { gap: space.xs },
  label: { color: colors.muted, fontSize: 13 },
  input: {
    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 10,
    paddingHorizontal: space.m, paddingVertical: 10, fontSize: 16, color: colors.text,
  },
  inputMultiline: { minHeight: 110, textAlignVertical: 'top' },
  hint: { color: colors.muted, fontSize: 13 },
  card: { backgroundColor: colors.card, borderRadius: 14, padding: space.m, gap: space.s },
  title: { fontSize: 22, fontWeight: '700', color: colors.text },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  body: { fontSize: 15, color: colors.text },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, alignItems: 'center' },
  banner: { borderRadius: 12, padding: space.m, gap: space.s },
  badge: {
    alignSelf: 'flex-start', borderRadius: 8, overflow: 'hidden', paddingHorizontal: space.s,
    paddingVertical: 2, fontSize: 12, fontWeight: '600',
  },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: 40 },
  monthHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  week: { flexDirection: 'row' },
  dayCell: { flex: 1, textAlign: 'center' },
  dayButton: { alignItems: 'center', justifyContent: 'center', minHeight: 38, borderRadius: 19 },
  today: { color: colors.primary, fontWeight: '800', textDecorationLine: 'underline' },
});
