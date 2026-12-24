import { useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import DateTimePicker, {
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';

import {
  cancelItemReminder,
  formatReminderLabel,
  getNotificationPermissionStatus,
  getPresetReminderDates,
  requestNotificationPermission,
  scheduleItemReminder,
} from '@/lib/reminders';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import type { ItemRow } from '@/types/database';

interface ReminderSheetProps {
  visible: boolean;
  item: ItemRow | null;
  onClose: () => void;
  onSave: (itemId: string, reminderAt: string | null) => Promise<void>;
}

export function ReminderSheet({ visible, item, onClose, onSave }: ReminderSheetProps) {
  const [showPicker, setShowPicker] = useState(false);
  const [pickerMode, setPickerMode] = useState<'date' | 'time'>('date');
  const [customDate, setCustomDate] = useState<Date>(() => new Date(Date.now() + 3600_000));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible && item) {
      setShowPicker(false);
      setPickerMode('date');
      setCustomDate(
        item.reminder_at ? new Date(item.reminder_at) : new Date(Date.now() + 3600_000)
      );
    }
  }, [visible, item]);

  if (!item) return null;

  const { tonight, tomorrow, weekend } = getPresetReminderDates();

  const ensurePermission = async (): Promise<boolean> => {
    const status = await getNotificationPermissionStatus();
    if (status.granted) return true;

    if (!status.canAskAgain) {
      Alert.alert(
        'Notifications are off',
        'Enable notifications in Settings so Samvya can remind you later.',
        [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open settings', onPress: () => Linking.openSettings() },
        ]
      );
      return false;
    }

    return new Promise((resolve) => {
      Alert.alert(
        'Remind you later?',
        'Allow notifications so Samvya can gently remind you about items you want to revisit.',
        [
          { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
          {
            text: 'Allow',
            onPress: async () => {
              const granted = await requestNotificationPermission();
              resolve(granted);
            },
          },
        ]
      );
    });
  };

  const handleSelectDate = async (date: Date) => {
    if (saving) return;
    setSaving(true);
    try {
      const granted = await ensurePermission();
      if (granted) {
        await scheduleItemReminder({
          itemId: item.id,
          noteId: item.note_id ?? '',
          conversationId: item.source_conversation_id ?? null,
          itemText: item.text,
          fireAt: date,
        });
      }
      await onSave(item.id, date.toISOString());
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleClearReminder = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await cancelItemReminder(item.id);
      await onSave(item.id, null);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handlePickerChange = (event: DateTimePickerEvent, selected?: Date) => {
    if (event.type === 'dismissed') {
      setShowPicker(false);
      return;
    }
    const next = selected ?? customDate;
    setCustomDate(next);

    if (Platform.OS === 'android') {
      if (pickerMode === 'date') {
        setPickerMode('time');
      } else {
        setShowPicker(false);
        handleSelectDate(next);
      }
    }
  };

  const isSamePreset = (preset: Date) =>
    item.reminder_at
      ? Math.abs(new Date(item.reminder_at).getTime() - preset.getTime()) < 120_000
      : false;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropTouch} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <Text style={styles.title}>Remind me</Text>
          <Text style={styles.itemPreview} numberOfLines={2}>
            {item.text}
          </Text>

          {item.reminder_at ? (
            <Text style={styles.currentLabel}>
              Set for {formatReminderLabel(item.reminder_at)}
            </Text>
          ) : null}

          <View style={styles.chipsWrap}>
            <Pressable
              onPress={() => handleSelectDate(tonight)}
              disabled={saving}
              style={[styles.chip, isSamePreset(tonight) && styles.chipActive]}
              accessibilityRole="button"
              accessibilityLabel="Tonight 8 pm"
            >
              <Text
                style={[styles.chipText, isSamePreset(tonight) && styles.chipTextActive]}
              >
                Tonight 8 pm
              </Text>
            </Pressable>

            <Pressable
              onPress={() => handleSelectDate(tomorrow)}
              disabled={saving}
              style={[styles.chip, isSamePreset(tomorrow) && styles.chipActive]}
              accessibilityRole="button"
              accessibilityLabel="Tomorrow 9 am"
            >
              <Text
                style={[styles.chipText, isSamePreset(tomorrow) && styles.chipTextActive]}
              >
                Tomorrow 9 am
              </Text>
            </Pressable>

            <Pressable
              onPress={() => handleSelectDate(weekend)}
              disabled={saving}
              style={[styles.chip, isSamePreset(weekend) && styles.chipActive]}
              accessibilityRole="button"
              accessibilityLabel="This weekend"
            >
              <Text
                style={[styles.chipText, isSamePreset(weekend) && styles.chipTextActive]}
              >
                This weekend
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                setPickerMode('date');
                setShowPicker(true);
              }}
              disabled={saving}
              style={styles.chip}
              accessibilityRole="button"
              accessibilityLabel="Pick date and time"
            >
              <Text style={styles.chipText}>Pick date and time</Text>
            </Pressable>

            <Pressable
              onPress={handleClearReminder}
              disabled={saving}
              style={[styles.chip, !item.reminder_at && styles.chipActive]}
              accessibilityRole="button"
              accessibilityLabel="No reminder"
            >
              <Text
                style={[styles.chipText, !item.reminder_at && styles.chipTextActive]}
              >
                No reminder
              </Text>
            </Pressable>
          </View>

          {showPicker ? (
            <View style={styles.pickerContainer}>
              <DateTimePicker
                value={customDate}
                mode={Platform.OS === 'ios' ? 'datetime' : pickerMode}
                display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                minimumDate={new Date()}
                onChange={handlePickerChange}
                themeVariant="light"
              />
              {Platform.OS === 'ios' ? (
                <Pressable
                  onPress={() => handleSelectDate(customDate)}
                  disabled={saving}
                  style={styles.confirmPickerButton}
                  accessibilityRole="button"
                  accessibilityLabel="Set reminder time"
                >
                  <Text style={styles.confirmPickerText}>Set reminder</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 10, 10, 0.35)',
    justifyContent: 'flex-end',
  },
  backdropTouch: {
    flex: 1,
  },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: radii.card + 4,
    borderTopRightRadius: radii.card + 4,
    paddingHorizontal: spacing.screenPadding,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
    borderTopWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginBottom: spacing.md,
  },
  title: {
    ...typography.heading,
    marginBottom: spacing.xs,
  },
  itemPreview: {
    ...typography.body,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  currentLabel: {
    ...typography.captionMedium,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  chip: {
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  chipTextActive: {
    color: colors.accentText,
  },
  pickerContainer: {
    marginTop: spacing.md,
    gap: spacing.sm,
  },
  confirmPickerButton: {
    minHeight: layout.minTouchTarget + 4,
    borderRadius: radii.button,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmPickerText: {
    ...typography.bodyMedium,
    color: colors.accentText,
  },
});
