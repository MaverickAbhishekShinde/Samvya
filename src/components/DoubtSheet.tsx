import { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { formatDayHeader } from '@/utils/dates';

export interface DoubtSheetItem {
  id: string;
  text: string;
  status: 'open' | 'done' | 'superseded';
  note_recorded_at: string;
  topic_id: string | null;
  topic_name?: string | null;
}

interface DoubtSheetProps {
  visible: boolean;
  doubt: DoubtSheetItem | null;
  onClose: () => void;
  onTalkItThrough: (doubt: DoubtSheetItem) => Promise<void>;
  onToggleAnswered: (doubt: DoubtSheetItem) => Promise<void>;
}

export function DoubtSheet({
  visible,
  doubt,
  onClose,
  onTalkItThrough,
  onToggleAnswered,
}: DoubtSheetProps) {
  const [busy, setBusy] = useState(false);

  if (!doubt) return null;

  const handleTalk = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onTalkItThrough(doubt);
    } finally {
      setBusy(false);
    }
  };

  const handleAnswer = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onToggleAnswered(doubt);
      onClose();
    } finally {
      setBusy(false);
    }
  };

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

          <Text style={styles.questionText}>{doubt.text}</Text>

          <View style={styles.metaRow}>
            <Text style={styles.metaDate}>
              {formatDayHeader(doubt.note_recorded_at)}
            </Text>
            {doubt.topic_name ? (
              <View style={styles.topicTag}>
                <Text style={styles.topicTagText}>{doubt.topic_name}</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.actions}>
            <Pressable
              onPress={handleTalk}
              disabled={busy}
              style={({ pressed }) => [
                styles.primaryButton,
                (pressed || busy) && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Talk it through"
            >
              {busy ? (
                <ActivityIndicator color={colors.accentText} size="small" />
              ) : (
                <Text style={styles.primaryButtonText}>Talk it through</Text>
              )}
            </Pressable>

            <Pressable
              onPress={handleAnswer}
              disabled={busy}
              style={styles.secondaryButton}
              accessibilityRole="button"
              accessibilityLabel={
                doubt.status === 'done' ? 'Reopen' : 'Mark as answered'
              }
            >
              <Text style={styles.secondaryButtonText}>
                {doubt.status === 'done' ? 'Reopen' : 'Mark as answered'}
              </Text>
            </Pressable>
          </View>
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
    gap: spacing.md,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginBottom: spacing.xs,
  },
  questionText: {
    ...typography.heading,
    fontSize: 22,
    lineHeight: 28,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  metaDate: {
    ...typography.caption,
  },
  topicTag: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  topicTagText: {
    ...typography.caption,
    fontSize: 12,
    color: colors.textSecondary,
  },
  actions: {
    marginTop: spacing.sm,
    gap: spacing.xs,
  },
  primaryButton: {
    width: '100%',
    minHeight: layout.minTouchTarget + 10,
    borderRadius: radii.button,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    ...typography.bodyMedium,
    color: colors.accentText,
  },
  secondaryButton: {
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.8,
  },
});
