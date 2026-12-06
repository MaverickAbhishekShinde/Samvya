import { useRef } from 'react';
import {
  Animated,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Bell, Check } from 'lucide-react-native';

import type { DoubtListItem } from '@/lib/notes';
import { formatReminderLabel } from '@/lib/reminders';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { formatDayHeader } from '@/utils/dates';

interface SwipeableDoubtRowProps {
  item: DoubtListItem;
  onPress: () => void;
  onToggleDone: () => void;
}

const ACTION_WIDTH = 96;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatAnsweredDate(isoDate: string): string {
  const date = new Date(isoDate);
  return `Answered ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

function formatAskedAgo(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 2) return 'Asked just now';
  if (diffMin < 60) return `Asked ${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Asked ${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Asked 1 day ago';
  return `Asked ${diffDays} days ago`;
}

export function SwipeableSavedRow({
  item,
  onPress,
  onToggleDone,
}: SwipeableDoubtRowProps) {
  const translateX = useRef(new Animated.Value(0)).current;
  const isOpenRef = useRef(false);

  const actionLabel = item.status === 'done' ? 'Reopen' : 'Answered';

  const snapTo = (toValue: number) => {
    isOpenRef.current = toValue !== 0;
    Animated.timing(translateX, {
      toValue,
      duration: 180,
      useNativeDriver: true,
    }).start();
  };

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gesture) =>
        Math.abs(gesture.dx) > 10 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
      onPanResponderMove: (_evt, gesture) => {
        const base = isOpenRef.current ? -ACTION_WIDTH : 0;
        const next = Math.max(-ACTION_WIDTH - 16, Math.min(0, base + gesture.dx));
        translateX.setValue(next);
      },
      onPanResponderRelease: (_evt, gesture) => {
        if (gesture.dx < -45 || (isOpenRef.current && gesture.dx < 20)) {
          snapTo(-ACTION_WIDTH);
        } else {
          snapTo(0);
        }
      },
    })
  ).current;

  const handleActionPress = () => {
    snapTo(0);
    onToggleDone();
  };

  return (
    <View style={styles.wrapper}>
      <Pressable
        onPress={handleActionPress}
        style={styles.actionBackdrop}
        accessibilityRole="button"
        accessibilityLabel={`Mark as ${actionLabel}`}
      >
        <Check size={16} color={colors.accentText} strokeWidth={1.75} />
        <Text style={styles.actionText}>{actionLabel}</Text>
      </Pressable>

      <Animated.View
        style={[styles.cardContainer, { transform: [{ translateX }] }]}
        {...panResponder.panHandlers}
      >
        <Pressable
          onPress={() => {
            if (isOpenRef.current) {
              snapTo(0);
              return;
            }
            onPress();
          }}
          style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
          accessibilityRole="button"
          accessibilityLabel={item.text}
        >
          <Text
            style={[styles.itemText, item.status === 'done' && styles.itemTextDone]}
            maxFontSizeMultiplier={1.3}
          >
            {item.text}
          </Text>
          <View style={styles.metaRow}>
            <View style={styles.metaLeft}>
              <Text style={styles.metaText}>
                {formatDayHeader(item.note_recorded_at)}
              </Text>
              {item.topic_name ? (
                <View style={styles.topicTag}>
                  <Text style={styles.topicTagText} numberOfLines={1}>
                    {item.topic_name}
                  </Text>
                </View>
              ) : null}
            </View>
            {item.status === 'done' && item.answered_at ? (
              <Text style={styles.metaText}>
                {formatAnsweredDate(item.answered_at)}
              </Text>
            ) : item.status === 'open' && item.last_asked_at ? (
              <Text style={styles.metaText}>
                {formatAskedAgo(item.last_asked_at)}
              </Text>
            ) : item.reminder_at && item.status !== 'done' ? (
              <View style={styles.reminderPill}>
                <Bell size={12} color={colors.textSecondary} strokeWidth={1.75} />
                <Text style={styles.metaText}>{formatReminderLabel(item.reminder_at)}</Text>
              </View>
            ) : null}
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'relative',
    marginBottom: spacing.sm,
    borderRadius: radii.card,
    overflow: 'hidden',
    backgroundColor: colors.accent,
  },
  actionBackdrop: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: ACTION_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    backgroundColor: colors.accent,
  },
  actionText: {
    ...typography.captionMedium,
    color: colors.accentText,
  },
  cardContainer: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
    gap: spacing.xs,
    minHeight: layout.minTouchTarget + 12,
  },
  cardPressed: {
    opacity: 0.85,
  },
  itemText: {
    ...typography.body,
  },
  itemTextDone: {
    color: colors.textSecondary,
    textDecorationLine: 'line-through',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  metaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 1,
  },
  metaText: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  topicTag: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.pill,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
    maxWidth: 160,
  },
  topicTagText: {
    ...typography.caption,
    fontSize: 12,
    color: colors.textSecondary,
  },
  reminderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});
