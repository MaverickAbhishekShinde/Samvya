import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { ArrowLeft, Bell } from 'lucide-react-native';

import { ReminderSheet } from '@/components/ReminderSheet';
import { useAuth } from '@/contexts/AuthContext';
import { createScopedConversation } from '@/lib/chat';
import {
  fetchDoubtById,
  fetchDoubtInsights,
  type RelatedNoteQuote,
} from '@/lib/doubts';
import {
  updateItemReminder,
  updateItemStatus,
  type DoubtListItem,
} from '@/lib/notes';
import { cancelItemReminder, formatReminderLabel } from '@/lib/reminders';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import type { StudySuggestion } from '@/types/database';
import { formatDayHeader } from '@/utils/dates';
import { navigateBackOrHome } from '@/utils/navigation';

export default function DoubtDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();

  const [doubt, setDoubt] = useState<DoubtListItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [relatedQuotes, setRelatedQuotes] = useState<RelatedNoteQuote[]>([]);
  const [suggestions, setSuggestions] = useState<StudySuggestion[]>([]);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);

  const [showReminder, setShowReminder] = useState(false);
  const [startingChat, setStartingChat] = useState(false);

  const loadInsights = useCallback(async (itemId: string) => {
    setInsightsLoading(true);
    setInsightsError(null);
    try {
      const res = await fetchDoubtInsights(itemId);
      setRelatedQuotes(res.relatedQuotes);
      setSuggestions(res.studySuggestions);
    } catch (err) {
      setInsightsError(
        err instanceof Error ? err.message : 'Could not load study suggestions.'
      );
    } finally {
      setInsightsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!id || !user) {
      setLoading(false);
      return;
    }
    let active = true;
    (async () => {
      try {
        const item = await fetchDoubtById(id, user.id);
        if (!active) return;
        if (!item) {
          setError('Doubt not found.');
        } else {
          setDoubt(item);
          if (item.study_suggestions && item.study_suggestions.length > 0) {
            setSuggestions(item.study_suggestions);
          }
          loadInsights(item.id);
        }
      } catch {
        if (active) setError('Could not load doubt.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [id, user, loadInsights]);

  const handleSaveReminder = async (itemId: string, reminderAt: string | null) => {
    if (!user || !doubt) return;
    const prev = doubt.reminder_at;
    setDoubt({ ...doubt, reminder_at: reminderAt });
    try {
      await updateItemReminder(itemId, user.id, reminderAt);
    } catch {
      setDoubt({ ...doubt, reminder_at: prev });
    }
  };

  const handleTalkItThrough = async () => {
    if (!user || !doubt || startingChat) return;
    setStartingChat(true);
    try {
      const conv = await createScopedConversation({
        userId: user.id,
        scopeType: 'doubt',
        scopeId: doubt.id,
      });
      router.push({
        pathname: '/chat/[id]' as never,
        params: { id: conv.id, initialMessage: doubt.text },
      });
    } catch {
      Alert.alert('Could not start conversation. Try again.');
    } finally {
      setStartingChat(false);
    }
  };

  const handleToggleAnswered = async () => {
    if (!doubt) return;
    const nextStatus = doubt.status === 'done' ? 'open' : 'done';
    try {
      if (nextStatus === 'done') {
        await cancelItemReminder(doubt.id);
      }
      await updateItemStatus(doubt.id, nextStatus);
      setDoubt({ ...doubt, status: nextStatus });
      if (nextStatus === 'done') {
        navigateBackOrHome();
      }
    } catch {
      Alert.alert('Could not update status. Try again.');
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Pressable
            onPress={navigateBackOrHome}
            style={styles.iconButton}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={1.5} />
          </Pressable>
        </View>
        <View style={styles.center}>
          <ActivityIndicator color={colors.textSecondary} size="small" />
        </View>
      </SafeAreaView>
    );
  }

  if (error || !doubt) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Pressable
            onPress={navigateBackOrHome}
            style={styles.iconButton}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={1.5} />
          </Pressable>
        </View>
        <View style={styles.center}>
          <Text style={styles.errorText}>{error ?? 'Doubt not found.'}</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          onPress={navigateBackOrHome}
          style={styles.iconButton}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={1.5} />
        </Pressable>
        <Pressable
          onPress={() => setShowReminder(true)}
          style={styles.iconButton}
          accessibilityRole="button"
          accessibilityLabel={
            doubt.reminder_at
              ? `Reminder set for ${formatReminderLabel(doubt.reminder_at)}`
              : 'Set reminder'
          }
        >
          <Bell
            size={20}
            color={doubt.reminder_at ? colors.textPrimary : colors.textSecondary}
            strokeWidth={doubt.reminder_at ? 2 : 1.5}
          />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.questionText}>{doubt.text}</Text>

        <View style={styles.metaRow}>
          <Text style={styles.metaDate}>
            {formatDayHeader(doubt.note_recorded_at)}
          </Text>
          {doubt.topic_id && doubt.topic_name ? (
            <Pressable
              onPress={() => router.push(`/topic/${doubt.topic_id}` as Href)}
              style={styles.topicTag}
              accessibilityRole="button"
              accessibilityLabel={`Topic: ${doubt.topic_name}`}
            >
              <Text style={styles.topicTagText}>{doubt.topic_name}</Text>
            </Pressable>
          ) : null}
        </View>

        {relatedQuotes.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionHeading}>From your notes</Text>
            <View style={styles.listStack}>
              {relatedQuotes.map((q) => (
                <Pressable
                  key={q.item_id}
                  onPress={() =>
                    router.push({
                      pathname: '/note/[id]',
                      params: { id: q.note_id, highlightItemId: q.item_id },
                    })
                  }
                  style={({ pressed }) => [styles.quoteCard, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`From ${formatDayHeader(q.date)}: ${q.quote}`}
                >
                  <Text style={styles.quoteText}>“{q.quote}”</Text>
                  <Text style={styles.quoteDate}>{formatDayHeader(q.date)}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionHeading}>What to study next</Text>
          {insightsLoading && suggestions.length === 0 ? (
            <ActivityIndicator
              color={colors.textSecondary}
              size="small"
              style={styles.loader}
            />
          ) : insightsError && suggestions.length === 0 ? (
            <View style={styles.errorRow}>
              <Text style={styles.errorText}>{insightsError}</Text>
              <Pressable
                onPress={() => loadInsights(doubt.id)}
                style={styles.retryButton}
                accessibilityRole="button"
                accessibilityLabel="Retry"
              >
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </View>
          ) : suggestions.length > 0 ? (
            <View style={styles.listStack}>
              {suggestions.map((s, idx) => (
                <View key={`${s.concept}-${idx}`} style={styles.suggestionRow}>
                  <Text style={styles.conceptName}>{s.concept}</Text>
                  <Text style={styles.conceptReason}>{s.reason}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        <View style={styles.actionsBlock}>
          <Pressable
            onPress={handleTalkItThrough}
            disabled={startingChat}
            style={({ pressed }) => [
              styles.primaryButton,
              (pressed || startingChat) && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Talk it through"
          >
            {startingChat ? (
              <ActivityIndicator color={colors.accentText} size="small" />
            ) : (
              <Text style={styles.primaryButtonText}>Talk it through</Text>
            )}
          </Pressable>

          <Pressable
            onPress={handleToggleAnswered}
            style={styles.secondaryButton}
            accessibilityRole="button"
            accessibilityLabel={
              doubt.status === 'done' ? 'Reopen doubt' : 'Mark as answered'
            }
          >
            <Text style={styles.secondaryButtonText}>
              {doubt.status === 'done' ? 'Reopen' : 'Mark as answered'}
            </Text>
          </Pressable>
        </View>
      </ScrollView>

      <ReminderSheet
        visible={showReminder}
        item={doubt}
        onClose={() => setShowReminder(false)}
        onSave={handleSaveReminder}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.screenPadding,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
  },
  iconButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
    gap: spacing.xl,
  },
  questionText: {
    ...typography.title,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: -spacing.md,
  },
  metaDate: {
    ...typography.caption,
  },
  topicTag: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  topicTagText: {
    ...typography.caption,
    color: colors.textPrimary,
  },
  section: {
    gap: spacing.sm,
  },
  sectionHeading: {
    ...typography.captionMedium,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  listStack: {
    gap: spacing.sm,
  },
  quoteCard: {
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
    gap: spacing.xs,
  },
  quoteText: {
    ...typography.reading,
  },
  quoteDate: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  loader: {
    alignSelf: 'flex-start',
    marginVertical: spacing.sm,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  errorText: {
    ...typography.caption,
    color: colors.error,
  },
  retryButton: {
    minHeight: layout.minTouchTarget - 8,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  retryText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  suggestionRow: {
    paddingVertical: spacing.sm,
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
    gap: 2,
  },
  conceptName: {
    ...typography.bodyMedium,
  },
  conceptReason: {
    ...typography.body,
    color: colors.textSecondary,
  },
  actionsBlock: {
    gap: spacing.sm,
    marginTop: spacing.sm,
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
    opacity: 0.75,
  },
});
