import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { ArrowLeft, ChevronDown, ChevronUp, MoreHorizontal } from 'lucide-react-native';

import { ChatInputBar } from '@/components/ChatInputBar';
import { ChatMessageList } from '@/components/ChatMessageList';
import { SaveToLearnSheet } from '@/components/SaveToLearnSheet';
import { useAuth } from '@/contexts/AuthContext';
import {
  createScopedConversation,
  fetchConversationDetail,
  getOrCreateScopedConversation,
  saveLearnItemFromChat,
  sendChatReply,
  type UsedContextNote,
} from '@/lib/chat';
import { deleteItem, reopenDoubt, resolveDoubt } from '@/lib/notes';
import { cancelItemReminder } from '@/lib/reminders';
import { supabase } from '@/lib/supabase';
import { colors, layout, radii, shadows, spacing, typography } from '@/theme/tokens';
import type { MessageRow } from '@/types/database';
import { formatDayHeader } from '@/utils/dates';
import { navigateBackOrHome } from '@/utils/navigation';

const ASK_SUGGESTIONS = [
  'What have I learned this week?',
  'What am I confused about?',
  'What should I revisit?',
];

export default function AskScreen() {
  const {
    conversationId: paramConvId,
    initialMessage,
    doubtId: paramDoubtId,
  } = useLocalSearchParams<{
    conversationId?: string;
    initialMessage?: string;
    doubtId?: string;
  }>();
  const { user } = useAuth();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const initialSentRef = useRef(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const learnUndoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [conversationId, setConversationId] = useState<string | null>(
    paramConvId ?? null
  );
  const [doubtId, setDoubtId] = useState<string | null>(paramDoubtId ?? null);
  const [showClearPrompt, setShowClearPrompt] = useState(false);
  const [showUndoAnswered, setShowUndoAnswered] = useState(false);
  const [suggestedLearnMap, setSuggestedLearnMap] = useState<Record<string, string>>({});
  const [learnSheetOpen, setLearnSheetOpen] = useState(false);
  const [learnInitialText, setLearnInitialText] = useState('');
  const [learnBanner, setLearnBanner] = useState<{ itemId: string; topicName: string } | null>(
    null
  );
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [usedNotes, setUsedNotes] = useState<UsedContextNote[]>([]);
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [focusTopicName, setFocusTopicName] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lastFailedMsg, setLastFailedMsg] = useState<string | null>(null);

  const hydrateFromConversation = useCallback(async (convId: string) => {
    const detail = await fetchConversationDetail(convId);
    if (!detail) return;
    setMessages(detail.messages);

    if (detail.conversation.scope_type === 'doubt' && detail.conversation.scope_id) {
      setDoubtId(detail.conversation.scope_id);
      if (detail.messages.some((m) => m.role === 'assistant')) {
        setShowClearPrompt(true);
      }
    }

    const uniqueNotes = new Map<string, UsedContextNote>();
    for (const m of detail.messages) {
      for (const s of m.sources ?? []) {
        if (!uniqueNotes.has(s.note_id)) {
          uniqueNotes.set(s.note_id, {
            note_id: s.note_id,
            title: s.quote,
            recorded_at: s.date,
          });
        }
      }
    }
    setUsedNotes(uniqueNotes.size > 0 ? Array.from(uniqueNotes.values()) : []);
  }, []);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    let active = true;
    (async () => {
      try {
        if (paramConvId) {
          if (!active) return;
          setConversationId(paramConvId);
          await hydrateFromConversation(paramConvId);
        } else {
          const conv = await getOrCreateScopedConversation({
            userId: user.id,
            scopeType: 'home',
            scopeId: null,
          });
          if (!active) return;
          setConversationId(conv.id);
          await hydrateFromConversation(conv.id);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, [user, paramConvId, hydrateFromConversation]);

  const handleSend = useCallback(
    async (overrideText?: string, isRetry = false) => {
      if (!user || thinking) return;
      const text = (overrideText ?? draft).trim();
      if (!text) return;

      setErrorText(null);
      setLastFailedMsg(null);
      if (!overrideText) setDraft('');

      let activeConvId = conversationId;
      if (!activeConvId) {
        try {
          const conv = await createScopedConversation({
            userId: user.id,
            scopeType: 'home',
            scopeId: null,
          });
          activeConvId = conv.id;
          setConversationId(conv.id);
        } catch {
          setErrorText("Couldn't answer. Try again");
          setLastFailedMsg(text);
          return;
        }
      }

      if (!isRetry) {
        const tempMsg: MessageRow = {
          id: `temp-${Date.now()}`,
          conversation_id: activeConvId,
          user_id: user.id,
          role: 'user',
          content: text,
          sources: [],
          created_at: new Date().toISOString(),
        };
        setMessages((curr) => [...curr, tempMsg]);
      }

      setThinking(true);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);

      if (!isRetry) {
        supabase
          .from('events')
          .insert({
            user_id: user.id,
            name: 'ask_message_sent',
            props: { conversation_id: activeConvId },
          })
          .then(() => {});
      }

      try {
        const res = await sendChatReply({
          conversationId: activeConvId,
          message: text,
          skipSaveUser: isRetry,
          mode: 'text',
        });
        setMessages((curr) => [...curr, res.message]);
        if (res.suggestedLearnText) {
          setSuggestedLearnMap((curr) => ({
            ...curr,
            [res.message.id]: res.suggestedLearnText as string,
          }));
        }
        if (res.usedNotes.length > 0) {
          setUsedNotes(res.usedNotes);
        }
        if (res.focusTopic) {
          setFocusTopicName(res.focusTopic.name);
        }
        if (doubtId) {
          setShowClearPrompt(true);
        }
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
      } catch (err) {
        setErrorText(
          err instanceof Error ? err.message : "Couldn't answer. Try again"
        );
        setLastFailedMsg(text);
      } finally {
        setThinking(false);
      }
    },
    [user, thinking, draft, conversationId]
  );

  useEffect(() => {
    if (!loading && conversationId && initialMessage && !initialSentRef.current) {
      initialSentRef.current = true;
      handleSend(initialMessage);
    }
  }, [loading, conversationId, initialMessage, handleSend]);

  const handleYesClear = async () => {
    if (!doubtId || !user) return;
    setShowClearPrompt(false);
    setShowUndoAnswered(true);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => {
      setShowUndoAnswered(false);
    }, 5000);

    try {
      await cancelItemReminder(doubtId);
      await resolveDoubt({ itemId: doubtId, userId: user.id, via: 'ask' });
    } catch {
      setShowUndoAnswered(false);
      setShowClearPrompt(true);
    }
  };

  const handleUndoAnswered = async () => {
    if (!doubtId) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setShowUndoAnswered(false);
    setShowClearPrompt(true);
    await reopenDoubt(doubtId).catch(() => {});
  };

  const handleOpenSaveToLearn = (msg: MessageRow) => {
    setLearnInitialText(suggestedLearnMap[msg.id] ?? '');
    setLearnSheetOpen(true);
  };

  const handleSaveLearnItem = async (text: string) => {
    const saved = await saveLearnItemFromChat({
      text,
      sourceConversationId: conversationId,
    });
    setLearnBanner({ itemId: saved.itemId, topicName: saved.topicName });
    if (learnUndoTimerRef.current) clearTimeout(learnUndoTimerRef.current);
    learnUndoTimerRef.current = setTimeout(() => {
      setLearnBanner(null);
    }, 5000);
  };

  const handleUndoLearnItem = async () => {
    if (!learnBanner || !user) return;
    const { itemId } = learnBanner;
    if (learnUndoTimerRef.current) clearTimeout(learnUndoTimerRef.current);
    setLearnBanner(null);
    try {
      await deleteItem(itemId, user.id);
    } catch {
      // Ignore undo error if already removed
    }
  };

  const handleNewChat = async () => {
    if (!user || thinking) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    if (learnUndoTimerRef.current) clearTimeout(learnUndoTimerRef.current);
    setErrorText(null);
    setLastFailedMsg(null);
    setMessages([]);
    setSuggestedLearnMap({});
    setLearnBanner(null);
    setUsedNotes([]);
    setNotesExpanded(false);
    setFocusTopicName(null);
    setDoubtId(null);
    setShowClearPrompt(false);
    setShowUndoAnswered(false);
    try {
      const conv = await createScopedConversation({
        userId: user.id,
        scopeType: 'home',
        scopeId: null,
      });
      setConversationId(conv.id);
    } catch {
      setConversationId(null);
    }
  };

  const handleOpenMenu = () => {
    const hasUserTurns = messages.some((m) => m.role === 'user');
    Alert.alert('Options', undefined, [
      {
        text: 'Save what I said as a note',
        onPress: () => {
          if (!hasUserTurns || !conversationId) {
            Alert.alert('Nothing to save yet', 'Send a message first.');
            return;
          }
          router.push(`/wrap-up/${conversationId}` as Href);
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Pressable
            onPress={navigateBackOrHome}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={1.5} />
          </Pressable>
          <Text style={styles.headerTitle}>Ask</Text>
          <View style={styles.newChatButton} />
        </View>
        <View style={styles.center}>
          <ActivityIndicator color={colors.textSecondary} size="small" />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <Pressable
            onPress={navigateBackOrHome}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={1.5} />
          </Pressable>
          <Text style={styles.headerTitle}>Ask</Text>
          <View style={styles.headerRight}>
            <Pressable
              onPress={handleNewChat}
              disabled={thinking}
              style={styles.newChatButton}
              accessibilityRole="button"
              accessibilityLabel="New chat"
            >
              <Text style={styles.newChatText}>New chat</Text>
            </Pressable>
            <Pressable
              onPress={handleOpenMenu}
              disabled={thinking}
              style={styles.menuButton}
              accessibilityRole="button"
              accessibilityLabel="Ask options"
            >
              <MoreHorizontal size={20} color={colors.textPrimary} strokeWidth={1.5} />
            </Pressable>
          </View>
        </View>

        {usedNotes.length > 0 || focusTopicName ? (
          <View style={styles.contextBanner}>
            {focusTopicName ? (
              <Text style={styles.handoffText}>
                Now talking about {focusTopicName}
              </Text>
            ) : null}

            {usedNotes.length > 0 ? (
              <>
                <Pressable
                  onPress={() => setNotesExpanded((prev) => !prev)}
                  style={styles.contextHeader}
                  accessibilityRole="button"
                  accessibilityLabel={`Using ${usedNotes.length} of your notes`}
                >
                  <Text style={styles.contextText}>
                    Using {usedNotes.length} of your{' '}
                    {usedNotes.length === 1 ? 'note' : 'notes'}
                  </Text>
                  {notesExpanded ? (
                    <ChevronUp size={15} color={colors.textSecondary} strokeWidth={1.5} />
                  ) : (
                    <ChevronDown size={15} color={colors.textSecondary} strokeWidth={1.5} />
                  )}
                </Pressable>

                {notesExpanded ? (
                  <View style={styles.contextList}>
                    {usedNotes.map((n) => (
                      <Pressable
                        key={n.note_id}
                        onPress={() => router.push(`/note/${n.note_id}`)}
                        style={styles.contextNoteRow}
                        accessibilityRole="button"
                        accessibilityLabel={`Open note ${n.title}`}
                      >
                        <Text style={styles.contextNoteTitle} numberOfLines={1}>
                          {n.title}
                        </Text>
                        <Text style={styles.contextNoteDate}>
                          {n.recorded_at.includes('T')
                            ? formatDayHeader(n.recorded_at)
                            : n.recorded_at}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </>
            ) : null}
          </View>
        ) : null}

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.messagesScroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <ChatMessageList
            messages={messages}
            userId={user?.id ?? null}
            thinking={thinking}
            errorText={errorText}
            onRetry={lastFailedMsg ? () => handleSend(lastFailedMsg, true) : undefined}
            onSaveToLearn={handleOpenSaveToLearn}
          />
        </ScrollView>

        <View style={styles.bottomWrapper}>
          {learnBanner ? (
            <View style={styles.clearPromptRow}>
              <Text style={styles.clearPromptText}>
                Added to {learnBanner.topicName}.
              </Text>
              <Pressable
                onPress={handleUndoLearnItem}
                style={styles.clearActionTextButton}
                accessibilityRole="button"
                accessibilityLabel="Undo added to learn"
              >
                <Text style={styles.undoLinkText}>Undo</Text>
              </Pressable>
            </View>
          ) : null}

          {showUndoAnswered ? (
            <View style={styles.clearPromptRow}>
              <Text style={styles.clearPromptText}>Marked as answered.</Text>
              <Pressable
                onPress={handleUndoAnswered}
                style={styles.clearActionTextButton}
                accessibilityRole="button"
                accessibilityLabel="Undo marked as answered"
              >
                <Text style={styles.undoLinkText}>Undo</Text>
              </Pressable>
            </View>
          ) : doubtId && showClearPrompt && !thinking ? (
            <View style={styles.clearPromptRow}>
              <Text style={styles.clearPromptText}>Is this clear now?</Text>
              <View style={styles.clearActions}>
                <Pressable
                  onPress={handleYesClear}
                  style={styles.clearPrimaryChip}
                  accessibilityRole="button"
                  accessibilityLabel="Yes, clear"
                >
                  <Text style={styles.clearPrimaryText}>Yes, clear</Text>
                </Pressable>
                <Pressable
                  onPress={() => setShowClearPrompt(false)}
                  style={styles.clearSecondaryChip}
                  accessibilityRole="button"
                  accessibilityLabel="Not yet"
                >
                  <Text style={styles.clearSecondaryText}>Not yet</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {messages.length === 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.suggestionsRow}
            >
              {ASK_SUGGESTIONS.map((chip) => (
                <Pressable
                  key={chip}
                  onPress={() => handleSend(chip)}
                  style={({ pressed }) => [
                    styles.suggestionChip,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={chip}
                >
                  <Text style={styles.suggestionChipText}>{chip}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          <ChatInputBar
            value={draft}
            onChangeText={setDraft}
            onSend={() => handleSend()}
            placeholder="Ask about what you've learned"
            disabled={thinking}
          />
        </View>
      </KeyboardAvoidingView>

      <SaveToLearnSheet
        visible={learnSheetOpen}
        initialText={learnInitialText}
        onClose={() => setLearnSheetOpen(false)}
        onSave={handleSaveLearnItem}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
  },
  backButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    ...typography.bodyMedium,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  newChatButton: {
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  menuButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newChatText: {
    ...typography.captionMedium,
    color: colors.textSecondary,
  },
  contextBanner: {
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.xs,
  },
  handoffText: {
    ...typography.caption,
    color: colors.textTertiary,
    textAlign: 'center',
    paddingTop: spacing.xs,
  },
  contextHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: layout.minTouchTarget,
  },
  contextText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  contextList: {
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
    gap: spacing.xs,
  },
  contextNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radii.card - 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
  },
  contextNoteTitle: {
    ...typography.captionMedium,
    flex: 1,
  },
  contextNoteDate: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  messagesScroll: {
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.lg,
  },
  bottomWrapper: {
    backgroundColor: colors.background,
  },
  clearPromptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.sm,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
    gap: spacing.sm,
  },
  clearPromptText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  clearActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  clearPrimaryChip: {
    minHeight: 34,
    paddingHorizontal: spacing.sm + 4,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    justifyContent: 'center',
  },
  clearPrimaryText: {
    ...typography.captionMedium,
    color: colors.accentText,
  },
  clearSecondaryChip: {
    minHeight: 34,
    paddingHorizontal: spacing.sm + 2,
    borderRadius: radii.pill,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
    justifyContent: 'center',
  },
  clearSecondaryText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  clearActionTextButton: {
    minHeight: 34,
    paddingHorizontal: spacing.sm,
    justifyContent: 'center',
  },
  undoLinkText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
    textDecorationLine: 'underline',
  },
  suggestionsRow: {
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.xs + 2,
    gap: spacing.sm,
  },
  suggestionChip: {
    minHeight: layout.minTouchTarget - 4,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.background,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    justifyContent: 'center',
    ...shadows.pill,
  },
  suggestionChipText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.75,
  },
});
