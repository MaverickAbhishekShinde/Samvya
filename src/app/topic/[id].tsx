import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { ArrowLeft, MoreHorizontal, Plus } from 'lucide-react-native';

import { ChatInputBar } from '@/components/ChatInputBar';
import { DoubtSheet, type DoubtSheetItem } from '@/components/DoubtSheet';
import { useAuth } from '@/contexts/AuthContext';
import { createScopedConversation } from '@/lib/chat';
import { markDoubtAskedNow, reopenDoubt, resolveDoubt } from '@/lib/notes';
import { cancelItemReminder } from '@/lib/reminders';
import {
  deleteTopic,
  fetchTopicHub,
  renameTopic,
  triggerTopicSummary,
  type TopicHubData,
} from '@/lib/topics';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { formatDayHeader, formatRelativeTime } from '@/utils/dates';
import { navigateBackOrHome } from '@/utils/navigation';

export default function TopicHubScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();

  const [data, setData] = useState<TopicHubData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [showAllDoubts, setShowAllDoubts] = useState(false);
  const [showAllNotes, setShowAllNotes] = useState(false);
  const [draftMessage, setDraftMessage] = useState('');
  const [startingChat, setStartingChat] = useState(false);
  const [selectedDoubt, setSelectedDoubt] = useState<DoubtSheetItem | null>(null);

  const loadHub = useCallback(
    async (isRefresh = false) => {
      if (!id || !user) {
        setLoading(false);
        return;
      }
      if (isRefresh) setRefreshing(true);
      setError(null);
      try {
        const hub = await fetchTopicHub(id, user.id);
        if (!hub) {
          setError('Topic not found.');
        } else {
          setData(hub);
          setNameDraft(hub.topic.name);
          // Backfill summary once in background if note items exist but summary is missing
          if (!hub.topic.summary && hub.recentNotes.length > 0) {
            triggerTopicSummary(hub.topic.id).then(() => {
              fetchTopicHub(id, user.id).then((updated) => {
                if (updated) setData(updated);
              });
            });
          }
        }
      } catch {
        setError('Could not load topic.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [id, user]
  );

  useFocusEffect(
    useCallback(() => {
      loadHub(false);
    }, [loadHub])
  );

  const handleSaveRename = async () => {
    setEditingName(false);
    if (!data) return;
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === data.topic.name) {
      setNameDraft(data.topic.name);
      return;
    }
    const prevName = data.topic.name;
    setData({ ...data, topic: { ...data.topic, name: trimmed } });
    try {
      await renameTopic(data.topic.id, trimmed);
    } catch {
      setData({ ...data, topic: { ...data.topic, name: prevName } });
      setNameDraft(prevName);
    }
  };

  const handleMenuPress = () => {
    if (!data) return;
    Alert.alert(data.topic.name, undefined, [
      { text: 'Rename', onPress: () => setEditingName(true) },
      {
        text: 'Delete topic',
        style: 'destructive',
        onPress: () => {
          Alert.alert(
            'Delete topic?',
            'Your notes and doubts will be kept and unlinked from this topic.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: async () => {
                  try {
                    await deleteTopic(data.topic.id);
                    navigateBackOrHome();
                  } catch {
                    Alert.alert('Could not delete topic. Try again.');
                  }
                },
              },
            ]
          );
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleNewConversation = async (initialMessage?: string) => {
    if (!data || !user || startingChat) return;
    setStartingChat(true);
    try {
      const conv = await createScopedConversation({
        userId: user.id,
        scopeType: 'topic',
        scopeId: data.topic.id,
      });
      if (initialMessage) {
        setDraftMessage('');
        router.push({
          pathname: '/chat/[id]' as never,
          params: { id: conv.id, initialMessage },
        });
      } else {
        router.push(`/chat/${conv.id}` as Href);
      }
    } catch {
      Alert.alert('Could not start conversation. Try again.');
    } finally {
      setStartingChat(false);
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

  if (error || !data) {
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
          <Text style={styles.errorText}>{error ?? 'Topic not found.'}</Text>
        </View>
      </SafeAreaView>
    );
  }

  const { topic, openDoubts, recentNotes, askTodos, conversations } = data;
  const visibleDoubts = showAllDoubts ? openDoubts : openDoubts.slice(0, 3);
  const visibleNotes = showAllNotes ? recentNotes : recentNotes.slice(0, 3);
  const canTruncateSummary = Boolean(topic.summary && topic.summary.length > 180);
  const formatAskDate = (iso: string) => {
    const d = new Date(iso);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `From Ask, ${d.getDate()} ${months[d.getMonth()]}`;
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <Pressable
            onPress={navigateBackOrHome}
            style={styles.iconButton}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={1.5} />
          </Pressable>

          {editingName ? (
            <TextInput
              value={nameDraft}
              onChangeText={setNameDraft}
              onBlur={handleSaveRename}
              onSubmitEditing={handleSaveRename}
              autoFocus
              returnKeyType="done"
              style={styles.headerTitleInput}
              accessibilityLabel="Topic name"
            />
          ) : (
            <Pressable
              onPress={() => setEditingName(true)}
              style={styles.headerTitleButton}
              accessibilityRole="button"
              accessibilityLabel={`Rename topic: ${topic.name}`}
            >
              <Text style={styles.headerTitle} numberOfLines={1}>
                {topic.name}
              </Text>
            </Pressable>
          )}

          <Pressable
            onPress={handleMenuPress}
            style={styles.iconButton}
            accessibilityRole="button"
            accessibilityLabel="Topic options"
          >
            <MoreHorizontal size={22} color={colors.textPrimary} strokeWidth={1.5} />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadHub(true)}
              tintColor={colors.textSecondary}
            />
          }
        >
          {/* 1. Learned so far */}
          <View style={styles.section}>
            <Text style={styles.sectionHeading}>Learned so far</Text>
            {topic.summary ? (
              <>
                <Text
                  style={styles.summaryText}
                  numberOfLines={summaryExpanded ? undefined : 4}
                >
                  {topic.summary}
                </Text>
                {canTruncateSummary ? (
                  <Pressable
                    onPress={() => setSummaryExpanded((prev) => !prev)}
                    style={styles.inlineLink}
                    accessibilityRole="button"
                    accessibilityLabel={summaryExpanded ? 'Show less' : 'Read more'}
                  >
                    <Text style={styles.inlineLinkText}>
                      {summaryExpanded ? 'Show less' : 'Read more'}
                    </Text>
                  </Pressable>
                ) : null}
                {topic.summary_updated_at ? (
                  <Text style={styles.caption}>
                    Updated {formatRelativeTime(topic.summary_updated_at)}
                  </Text>
                ) : null}
              </>
            ) : (
              <Text style={styles.emptySectionText}>Nothing here yet.</Text>
            )}
          </View>

          {/* 2. Open doubts */}
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeading}>Open doubts</Text>
              {openDoubts.length > 3 ? (
                <Pressable
                  onPress={() => setShowAllDoubts((prev) => !prev)}
                  style={styles.seeAllButton}
                  accessibilityRole="button"
                  accessibilityLabel={showAllDoubts ? 'Show fewer doubts' : 'See all doubts'}
                >
                  <Text style={styles.seeAllText}>
                    {showAllDoubts ? 'Show less' : 'See all'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {openDoubts.length === 0 ? (
              <Text style={styles.emptySectionText}>No open doubts.</Text>
            ) : (
              <View style={styles.rowsList}>
                {visibleDoubts.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() =>
                      setSelectedDoubt({
                        id: item.id,
                        text: item.text,
                        status: item.status,
                        note_recorded_at: item.note_recorded_at,
                        topic_id: item.topic_id,
                        topic_name: topic.name,
                      })
                    }
                    style={({ pressed }) => [styles.itemRow, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel={item.text}
                  >
                    <Text style={styles.itemText}>{item.text}</Text>
                    <Text style={styles.caption}>
                      {formatDayHeader(item.note_recorded_at)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>

          {/* 3. Recent notes */}
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeading}>Recent notes</Text>
              {recentNotes.length > 3 ? (
                <Pressable
                  onPress={() => setShowAllNotes((prev) => !prev)}
                  style={styles.seeAllButton}
                  accessibilityRole="button"
                  accessibilityLabel={showAllNotes ? 'Show fewer notes' : 'See all notes'}
                >
                  <Text style={styles.seeAllText}>
                    {showAllNotes ? 'Show less' : 'See all'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {recentNotes.length === 0 ? (
              <Text style={styles.emptySectionText}>No notes yet.</Text>
            ) : (
              <View style={styles.rowsList}>
                {visibleNotes.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      if (item.note_id) {
                        router.push({
                          pathname: '/note/[id]',
                          params: { id: item.note_id, highlightItemId: item.id },
                        });
                      }
                    }}
                    style={({ pressed }) => [styles.itemRow, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel={item.text}
                  >
                    <Text style={styles.itemText}>{item.text}</Text>
                    <Text style={styles.caption}>
                      {formatDayHeader(item.note_recorded_at)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>

          {askTodos.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionHeading}>Saved to learn</Text>
              <View style={styles.rowsList}>
                {askTodos.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      if (item.source_conversation_id) {
                        router.push(`/chat/${item.source_conversation_id}` as Href);
                      }
                    }}
                    style={({ pressed }) => [styles.itemRow, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel={item.text}
                  >
                    <Text style={styles.itemText}>{item.text}</Text>
                    <Text style={styles.caption}>
                      {formatAskDate(item.created_at)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          {/* 4. Conversations */}
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeading}>Conversations</Text>
              <View style={styles.convHeaderActions}>
                <Pressable
                  onPress={() => handleNewConversation()}
                  disabled={startingChat}
                  style={styles.newConvButton}
                  accessibilityRole="button"
                  accessibilityLabel="New conversation"
                >
                  <Plus size={14} color={colors.textPrimary} strokeWidth={1.75} />
                  <Text style={styles.newConvText}>New conversation</Text>
                </Pressable>
                {conversations.length > 0 ? (
                  <Pressable
                    onPress={() => router.push(`/conversations/${topic.id}` as Href)}
                    style={styles.seeAllButton}
                    accessibilityRole="button"
                    accessibilityLabel="See all conversations"
                  >
                    <Text style={styles.seeAllText}>See all</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
            {conversations.length === 0 ? (
              <Text style={styles.emptySectionText}>
                No conversations yet. Ask something below.
              </Text>
            ) : (
              <View style={styles.rowsList}>
                {conversations.slice(0, 3).map((conv) => (
                  <Pressable
                    key={conv.id}
                    onPress={() => router.push(`/chat/${conv.id}` as Href)}
                    style={({ pressed }) => [styles.itemRow, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel={conv.title || 'Untitled conversation'}
                  >
                    <Text style={styles.itemText}>
                      {conv.title || 'Untitled conversation'}
                    </Text>
                    <Text style={styles.caption}>
                      {formatRelativeTime(conv.updated_at)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        </ScrollView>

        <ChatInputBar
          value={draftMessage}
          onChangeText={setDraftMessage}
          onSend={() => {
            const trimmed = draftMessage.trim();
            if (trimmed) handleNewConversation(trimmed);
          }}
          placeholder={`Ask about ${topic.name}`}
          disabled={startingChat}
        />
      </KeyboardAvoidingView>

      <DoubtSheet
        visible={Boolean(selectedDoubt)}
        doubt={selectedDoubt}
        onClose={() => setSelectedDoubt(null)}
        onTalkItThrough={async (doubt) => {
          if (!user) return;
          const [conv] = await Promise.all([
            createScopedConversation({
              userId: user.id,
              scopeType: 'doubt',
              scopeId: doubt.id,
            }),
            markDoubtAskedNow(doubt.id).catch(() => {}),
          ]);
          setSelectedDoubt(null);
          router.push({
            pathname: '/ask' as never,
            params: {
              conversationId: conv.id,
              initialMessage: doubt.text,
              doubtId: doubt.id,
            },
          });
        }}
        onToggleAnswered={async (doubt) => {
          if (!user) return;
          const nextStatus = doubt.status === 'done' ? 'open' : 'done';
          if (nextStatus === 'done') {
            await cancelItemReminder(doubt.id);
            await resolveDoubt({ itemId: doubt.id, userId: user.id, via: 'manual' });
          } else {
            await reopenDoubt(doubt.id);
          }
          loadHub(false);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
  },
  iconButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleButton: {
    flex: 1,
    minHeight: layout.minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  headerTitle: {
    ...typography.heading,
    textAlign: 'center',
  },
  headerTitleInput: {
    flex: 1,
    ...typography.heading,
    textAlign: 'center',
    paddingVertical: 0,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: {
    ...typography.body,
    color: colors.error,
  },
  scrollContent: {
    paddingHorizontal: spacing.screenPadding,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.xl,
  },
  section: {
    gap: spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionHeading: {
    ...typography.captionMedium,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  seeAllButton: {
    minHeight: layout.minTouchTarget - 8,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  seeAllText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  newConvButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: layout.minTouchTarget - 8,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  convHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  newConvText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  summaryText: {
    ...typography.reading,
  },
  inlineLink: {
    minHeight: layout.minTouchTarget - 8,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  inlineLinkText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  caption: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  emptySectionText: {
    ...typography.body,
    color: colors.textTertiary,
  },
  rowsList: {
    gap: spacing.sm,
  },
  itemRow: {
    paddingVertical: spacing.sm,
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
    gap: 4,
  },
  itemText: {
    ...typography.body,
  },
  pressed: {
    opacity: 0.7,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.sm,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  inputField: {
    flex: 1,
    ...typography.body,
    minHeight: layout.minTouchTarget,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    color: colors.textPrimary,
  },
  barIconButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
