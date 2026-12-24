import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, ChevronDown, ChevronUp } from 'lucide-react-native';

import { ChatInputBar } from '@/components/ChatInputBar';
import { ChatMessageList } from '@/components/ChatMessageList';
import { SaveToLearnSheet } from '@/components/SaveToLearnSheet';
import { useAuth } from '@/contexts/AuthContext';
import {
  fetchConversationDetail,
  saveLearnItemFromChat,
  sendChatReply,
  type UsedContextNote,
} from '@/lib/chat';
import { deleteItem } from '@/lib/notes';
import { supabase } from '@/lib/supabase';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import type { ConversationRow, MessageRow } from '@/types/database';
import { formatDayHeader } from '@/utils/dates';
import { navigateBackOrHome } from '@/utils/navigation';

export default function ChatScreen() {
  const { id, initialMessage } = useLocalSearchParams<{
    id: string;
    initialMessage?: string;
  }>();
  const { user } = useAuth();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const initialSentRef = useRef(false);
  const learnUndoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [conversation, setConversation] = useState<ConversationRow | null>(null);
  const [scopeName, setScopeName] = useState('Samvya');
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [usedNotes, setUsedNotes] = useState<UsedContextNote[]>([]);
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [suggestedLearnMap, setSuggestedLearnMap] = useState<Record<string, string>>({});
  const [learnSheetOpen, setLearnSheetOpen] = useState(false);
  const [learnInitialText, setLearnInitialText] = useState('');
  const [learnBanner, setLearnBanner] = useState<{ itemId: string; topicName: string } | null>(
    null
  );

  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lastFailedMsg, setLastFailedMsg] = useState<string | null>(null);

  const loadChat = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }
    try {
      const detail = await fetchConversationDetail(id);
      if (!detail) return;
      setConversation(detail.conversation);
      setMessages(detail.messages);

      // Derive used notes from assistant sources already in messages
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
      if (uniqueNotes.size > 0) {
        setUsedNotes(Array.from(uniqueNotes.values()));
      }

      if (detail.conversation.scope_type === 'topic' && detail.conversation.scope_id) {
        const { data: t } = await supabase
          .from('topics')
          .select('name')
          .eq('id', detail.conversation.scope_id)
          .maybeSingle();
        if (t?.name) setScopeName(t.name);
      } else if (detail.conversation.scope_type === 'doubt') {
        setScopeName('Doubt');
      } else if (detail.conversation.scope_type === 'home') {
        setScopeName('Talk back');
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadChat();
  }, [loadChat]);

  const handleSend = useCallback(
    async (overrideText?: string, isRetry = false) => {
      if (!id || !user || thinking) return;
      const text = (overrideText ?? draft).trim();
      if (!text) return;

      setErrorText(null);
      setLastFailedMsg(null);
      if (!overrideText) setDraft('');

      if (!isRetry) {
        const tempMsg: MessageRow = {
          id: `temp-${Date.now()}`,
          conversation_id: id,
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

      try {
        const res = await sendChatReply({
          conversationId: id,
          message: text,
          skipSaveUser: isRetry,
        });
        setMessages((curr) => [...curr, res.message]);
        if (res.suggestedLearnText) {
          setSuggestedLearnMap((curr) => ({
            ...curr,
            [res.message.id]: res.suggestedLearnText as string,
          }));
        }
        if (res.title) {
          setConversation((curr) => (curr ? { ...curr, title: res.title } : curr));
        }
        if (res.usedNotes.length > 0) {
          setUsedNotes(res.usedNotes);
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
    [id, user, thinking, draft]
  );

  useEffect(() => {
    if (!loading && conversation && initialMessage && !initialSentRef.current) {
      initialSentRef.current = true;
      handleSend(initialMessage);
    }
  }, [loading, conversation, initialMessage, handleSend]);

  const handleOpenSaveToLearn = (msg: MessageRow) => {
    setLearnInitialText(suggestedLearnMap[msg.id] ?? '');
    setLearnSheetOpen(true);
  };

  const handleSaveLearnItem = async (text: string) => {
    const saved = await saveLearnItemFromChat({
      text,
      sourceConversationId: id ?? null,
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
          <View style={styles.headerCenter}>
            <Text style={styles.scopeName} numberOfLines={1}>
              {scopeName}
            </Text>
            <Text style={styles.convTitle} numberOfLines={1}>
              {conversation?.title || 'New conversation'}
            </Text>
          </View>
          <View style={styles.backButton} />
        </View>

        {usedNotes.length > 0 ? (
          <View style={styles.contextBanner}>
            <Pressable
              onPress={() => setNotesExpanded((prev) => !prev)}
              style={styles.contextHeader}
              accessibilityRole="button"
              accessibilityLabel={`Using ${usedNotes.length} of your notes`}
            >
              <Text style={styles.contextText}>
                Using {usedNotes.length} of your {usedNotes.length === 1 ? 'note' : 'notes'}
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

        {learnBanner ? (
          <View style={styles.learnBannerRow}>
            <Text style={styles.learnBannerText}>
              Added to {learnBanner.topicName}.
            </Text>
            <Pressable
              onPress={handleUndoLearnItem}
              style={styles.learnUndoButton}
              accessibilityRole="button"
              accessibilityLabel="Undo added to learn"
            >
              <Text style={styles.learnUndoText}>Undo</Text>
            </Pressable>
          </View>
        ) : null}

        <ChatInputBar
          value={draft}
          onChangeText={setDraft}
          onSend={() => handleSend()}
          placeholder={`Ask about ${scopeName}`}
          disabled={thinking}
        />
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
  headerCenter: {
    flex: 1,
    alignItems: 'center',
  },
  scopeName: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  convTitle: {
    ...typography.bodyMedium,
  },
  contextBanner: {
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.xs,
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
  learnBannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
  },
  learnBannerText: {
    ...typography.caption,
    color: colors.textSecondary,
    flex: 1,
  },
  learnUndoButton: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  learnUndoText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
    textDecorationLine: 'underline',
  },
});
