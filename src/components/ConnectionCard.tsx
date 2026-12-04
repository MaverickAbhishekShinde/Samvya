import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import type { EnrichedConnection } from '@/lib/connections';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import type { ConnectionKind } from '@/types/database';
import { formatDayHeader } from '@/utils/dates';

const KIND_HEADERS: Record<ConnectionKind, string> = {
  changed_mind: 'Different from before',
  possibly_resolved: 'You asked this before',
  recurring_doubt: "You've come back to this",
  builds_on: 'Builds on an earlier note',
};

const KIND_ACTIONS: Record<ConnectionKind, string[]> = {
  changed_mind: ["I've changed my mind", 'Earlier one still holds', 'Not related'],
  possibly_resolved: ['Mark as answered', 'Not yet'],
  recurring_doubt: ['Save to learn later', 'Dismiss'],
  builds_on: ['Dismiss'],
};

function formatShortDate(isoDate: string): string {
  const day = formatDayHeader(isoDate);
  if (day === 'Today' || day === 'Yesterday') return day;
  const date = new Date(isoDate);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${date.getDate()} ${months[date.getMonth()]}`;
}

interface ConnectionCardProps {
  connection: EnrichedConnection;
  newNoteRecordedAt: string;
  onRespond: (connection: EnrichedConnection, response: string) => void;
}

export function ConnectionCard({
  connection,
  newNoteRecordedAt,
  onRespond,
}: ConnectionCardProps) {
  const header = KIND_HEADERS[connection.kind];
  const actions = KIND_ACTIONS[connection.kind];
  const oldDateLabel = formatShortDate(connection.old_note_recorded_at);
  const newDateLabel = formatShortDate(newNoteRecordedAt);

  return (
    <View style={styles.card}>
      <Text style={styles.header}>{header}</Text>

      <Pressable
        onPress={() =>
          router.push({
            pathname: '/note/[id]',
            params: {
              id: connection.old_note_id,
              highlightItemId: connection.old_item_id,
            },
          })
        }
        style={({ pressed }) => [styles.quoteBlock, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`Open earlier note from ${oldDateLabel}: ${connection.old_item_text}`}
      >
        <Text style={styles.quoteLabel}>{oldDateLabel}:</Text>
        <Text style={styles.quoteText}>“{connection.old_item_text}”</Text>
      </Pressable>

      <View style={styles.quoteBlock}>
        <Text style={styles.quoteLabel}>{newDateLabel}:</Text>
        <Text style={styles.quoteText}>“{connection.new_item_text}”</Text>
      </View>

      {connection.explanation ? (
        <Text style={styles.explanation}>{connection.explanation}</Text>
      ) : null}

      <View style={styles.actionsWrap}>
        {actions.map((label, idx) => {
          const isPrimary = idx === 0 && actions.length > 1;
          return (
            <Pressable
              key={label}
              onPress={() => onRespond(connection, label)}
              style={({ pressed }) => [
                styles.actionButton,
                isPrimary && styles.actionButtonPrimary,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={label}
            >
              <Text
                style={[
                  styles.actionText,
                  isPrimary && styles.actionTextPrimary,
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
    gap: spacing.sm,
  },
  header: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  quoteBlock: {
    gap: 2,
  },
  quoteLabel: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  quoteText: {
    ...typography.body,
    color: colors.textPrimary,
  },
  explanation: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  actionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  actionButton: {
    minHeight: layout.minTouchTarget - 6,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
    justifyContent: 'center',
  },
  actionButtonPrimary: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  actionText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  actionTextPrimary: {
    color: colors.accentText,
  },
  pressed: {
    opacity: 0.75,
  },
});
