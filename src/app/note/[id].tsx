import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, Bell, ChevronDown, ChevronUp, Folder, Quote } from 'lucide-react-native';

import { ChangeTypeSheet, ITEM_TYPE_LABEL } from '@/components/ChangeTypeSheet';
import { ChatInputBar } from '@/components/ChatInputBar';
import { ChatMessageList } from '@/components/ChatMessageList';
import { ConnectionCard } from '@/components/ConnectionCard';
import { MoveToTopicSheet } from '@/components/MoveToTopicSheet';
import { ReminderSheet } from '@/components/ReminderSheet';
import { SaveToLearnSheet } from '@/components/SaveToLearnSheet';
import { useAuth } from '@/contexts/AuthContext';
import {
  fetchConversationDetail,
  getOrCreateScopedConversation,
  saveLearnItemFromChat,
  sendChatReply,
} from '@/lib/chat';
import {
  fetchNoteConnections,
  hasEarlierNotes,
  isNoteConnectionChecked,
  markNoteConnectionChecked,
  respondToConnection,
  runFindConnections,
  type EnrichedConnection,
} from '@/lib/connections';
import {
  deleteItem,
  fetchNoteDetail,
  updateItemReminder,
  updateItemText,
  updateItemType,
  updateNoteCleanText,
  updateNoteTitle,
} from '@/lib/notes';
import { cancelItemReminder, formatReminderLabel, scheduleItemReminder } from '@/lib/reminders';
import { moveItemToTopic } from '@/lib/topics';
import { colors, fonts, layout, radii, spacing, typography } from '@/theme/tokens';
import type { ItemRow, ItemType, MessageRow, NoteRow, TopicRow } from '@/types/database';
import { formatFullDateTime } from '@/utils/dates';
import { navigateBackOrHome } from '@/utils/navigation';

const NOTE_SUGGESTIONS = [
  'Explain this simply',
  'Quiz me on this',
  'What am I missing?',
];

const GROUP_META: { type: ItemType; label: string }[] = [
  { type: 'note', label: 'Notes' },
  { type: 'doubt', label: 'Doubts' },
  { type: 'todo', label: 'To learn' },
];

function formatSavedAsLine(items: ItemRow[]): string {
  if (items.length === 0) {
    return 'Saved as a note. Nothing to sort.';
  }
  const counts = { note: 0, doubt: 0, todo: 0 };
  for (const it of items) {
    counts[it.type] += 1;
  }
  const parts: string[] = [];
  if (counts.note > 0) {
    parts.push(`${counts.note} ${counts.note === 1 ? 'note' : 'notes'}`);
  }
  if (counts.doubt > 0) {
    parts.push(`${counts.doubt} ${counts.doubt === 1 ? 'doubt' : 'doubts'}`);
  }
  if (counts.todo > 0) {
    parts.push(`${counts.todo} to learn`);
  }
  return `Saved as ${parts.join(', ')}`;
}

function renderHighlightedText(text: string, quote: string | null) {
  if (!quote) {
    return <Text style={styles.readingText}>{text}</Text>;
  }
  const index = text.indexOf(quote);
  if (index === -1) {
    return <Text style={styles.readingText}>{text}</Text>;
  }

  const before = text.slice(0, index);
  const match = text.slice(index, index + quote.length);
  const after = text.slice(index + quote.length);

  return (
    <Text style={styles.readingText}>
      {before}
      <Text style={styles.highlightedQuote}>{match}</Text>
      {after}
    </Text>
  );
}

export default function NoteScreen() {
  const { id, highlightItemId, isNew } = useLocalSearchParams<{
    id: string;
    highlightItemId?: string;
    isNew?: string;
  }>();
  const [sortedMode, setSortedMode] = useState(isNew === '1');
  const { user } = useAuth();
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const inYourWordsY = useRef(0);
  const learnUndoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [note, setNote] = useState<NoteRow | null>(null);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const [editingCleanText, setEditingCleanText] = useState(false);
  const [cleanTextDraft, setCleanTextDraft] = useState('');
  const [savingCleanText, setSavingCleanText] = useState(false);

  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [itemDraft, setItemDraft] = useState('');

  const [expandedText, setExpandedText] = useState(false);
  const [highlightedQuote, setHighlightedQuote] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [reminderItem, setReminderItem] = useState<ItemRow | null>(null);
  const [changeTypeItem, setChangeTypeItem] = useState<ItemRow | null>(null);
  const [moveTopicItem, setMoveTopicItem] = useState<ItemRow | null>(null);
  const [connections, setConnections] = useState<EnrichedConnection[]>([]);
  const [checkingConnections, setCheckingConnections] = useState(false);

  const [noteCardCollapsed, setNoteCardCollapsed] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<MessageRow[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [chatThinking, setChatThinking] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastFailedMessage, setLastFailedMessage] = useState<string | null>(null);
  const [suggestedLearnMap, setSuggestedLearnMap] = useState<Record<string, string>>({});
  const [learnSheetOpen, setLearnSheetOpen] = useState(false);
  const [learnInitialText, setLearnInitialText] = useState('');
  const [learnBanner, setLearnBanner] = useState<{ itemId: string; topicName: string } | null>(
    null
  );

  const loadNote = useCallback(async () => {
    if (!id) {
      setError('Note not found.');
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const detail = await fetchNoteDetail(id);
      if (!detail) {
        setError('Note not found.');
      } else {
        setNote(detail.note);
        setTitleDraft(detail.note.title);
        setCleanTextDraft(detail.note.clean_text);
        setItems(detail.items);
      }
    } catch {
      setError('Could not load this note.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadNote();
  }, [loadNote]);

  // Load note-scoped conversation & messages when in Note detail mode
  useEffect(() => {
    if (!note || !user || sortedMode) return;
    let active = true;

    (async () => {
      try {
        const conv = await getOrCreateScopedConversation({
          userId: user.id,
          scopeType: 'note',
          scopeId: note.id,
        });
        if (!active) return;
        setConversationId(conv.id);

        const detail = await fetchConversationDetail(conv.id);
        if (active && detail) {
          setChatMessages(detail.messages);
        }
      } catch {
        // Ignore conversation load failure until user sends a message
      }
    })();

    return () => {
      active = false;
    };
  }, [note, user, sortedMode]);

  const handleSendNoteChat = async (overrideText?: string, isRetry = false) => {
    if (!user || !note || chatThinking) return;
    const text = (overrideText ?? chatDraft).trim();
    if (!text) return;

    setChatError(null);
    setLastFailedMessage(null);
    if (!overrideText) setChatDraft('');

    let convId = conversationId;
    if (!convId) {
      try {
        const conv = await getOrCreateScopedConversation({
          userId: user.id,
          scopeType: 'note',
          scopeId: note.id,
        });
        convId = conv.id;
        setConversationId(conv.id);
      } catch {
        setChatError("Couldn't answer. Try again");
        setLastFailedMessage(text);
        return;
      }
    }

    if (!isRetry) {
      const optimisticUserMsg: MessageRow = {
        id: `temp-${Date.now()}`,
        conversation_id: convId,
        user_id: user.id,
        role: 'user',
        content: text,
        sources: [],
        created_at: new Date().toISOString(),
      };
      setChatMessages((curr) => [...curr, optimisticUserMsg]);
    }

    setChatThinking(true);
    setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 80);

    try {
      const result = await sendChatReply({
        conversationId: convId,
        message: text,
        skipSaveUser: isRetry,
      });
      setChatMessages((curr) => [...curr, result.message]);
      if (result.suggestedLearnText) {
        setSuggestedLearnMap((curr) => ({
          ...curr,
          [result.message.id]: result.suggestedLearnText as string,
        }));
      }
      setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Couldn't answer. Try again");
      setLastFailedMessage(text);
    } finally {
      setChatThinking(false);
    }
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

  useEffect(() => {
    if (!note || !user) return;
    let active = true;

    (async () => {
      try {
        const existing = await fetchNoteConnections(note.id);
        if (!active) return;
        if (existing.length > 0) {
          setConnections(existing);
          return;
        }

        const alreadyChecked = await isNoteConnectionChecked(note.id);
        if (!active || alreadyChecked) return;

        const earlier = await hasEarlierNotes(user.id, note.id, note.recorded_at);
        if (!active || !earlier) return;

        setCheckingConnections(true);
        await runFindConnections(note.id);
        await markNoteConnectionChecked(note.id);
        if (!active) return;

        const fresh = await fetchNoteConnections(note.id);
        if (!active) return;
        setConnections(fresh);
      } catch {
        // Silence is better than a wrong suggestion or noisy error
      } finally {
        if (active) setCheckingConnections(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [note, user]);

  const handleConnectionResponse = async (
    connection: EnrichedConnection,
    response: string
  ) => {
    if (!user) return;
    const prev = connections;
    setConnections((curr) => curr.filter((c) => c.id !== connection.id));
    try {
      await respondToConnection({ connection, userId: user.id, response });
    } catch {
      setConnections(prev);
    }
  };

  const groupedItems = useMemo(() => {
    return GROUP_META.map((group) => ({
      ...group,
      items: items.filter((item) => item.type === group.type),
    })).filter((group) => group.items.length > 0);
  }, [items]);

  const handleSaveTitle = async () => {
    setEditingTitle(false);
    if (!note) return;
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === note.title) {
      setTitleDraft(note.title);
      return;
    }
    const previous = note.title;
    setNote({ ...note, title: trimmed });
    try {
      await updateNoteTitle(note.id, trimmed);
    } catch {
      setNote({ ...note, title: previous });
      setTitleDraft(previous);
    }
  };

  const handleStartEditItem = (item: ItemRow) => {
    setEditingItemId(item.id);
    setItemDraft(item.text);
  };

  const handleSaveItem = async (item: ItemRow) => {
    setEditingItemId(null);
    if (!user) return;
    const trimmed = itemDraft.trim();
    if (!trimmed || trimmed === item.text) return;

    const prevItems = items;
    setItems((curr) =>
      curr.map((x) =>
        x.id === item.id ? { ...x, text: trimmed, edited_by_user: true } : x
      )
    );
    try {
      await updateItemText(item.id, user.id, trimmed);
    } catch {
      setItems(prevItems);
    }
  };

  const handleDeleteItem = (item: ItemRow) => {
    if (!user) return;
    Alert.alert('Delete item?', item.text, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const prevItems = items;
          setItems((curr) => curr.filter((x) => x.id !== item.id));
          try {
            await cancelItemReminder(item.id);
            await deleteItem(item.id, user.id);
          } catch {
            setItems(prevItems);
          }
        },
      },
    ]);
  };

  const handleSelectItemType = async (item: ItemRow, nextType: ItemType) => {
    if (!user || item.type === nextType) return;
    const prev = items;
    setItems((curr) =>
      curr.map((x) => (x.id === item.id ? { ...x, type: nextType } : x))
    );
    try {
      await updateItemType(item.id, user.id, item.type, nextType, item.text);
    } catch {
      setItems(prev);
    }
  };

  const handleSaveCleanText = async () => {
    if (!note || !user || savingCleanText) return;
    const trimmed = cleanTextDraft.trim();
    if (!trimmed) return;
    if (trimmed === note.clean_text) {
      setEditingCleanText(false);
      return;
    }

    setSavingCleanText(true);
    try {
      const clearedIds = await updateNoteCleanText({
        noteId: note.id,
        userId: user.id,
        cleanText: trimmed,
        items,
      });
      setNote({ ...note, clean_text: trimmed, clean_text_edited: true });
      if (clearedIds.length > 0) {
        const clearedSet = new Set(clearedIds);
        setItems((curr) =>
          curr.map((it) =>
            clearedSet.has(it.id) ? { ...it, source_quote: null } : it
          )
        );
        if (highlightedQuote && !trimmed.includes(highlightedQuote)) {
          setHighlightedQuote(null);
        }
      }
      setEditingCleanText(false);
    } catch {
      Alert.alert('Could not save changes. Try again.');
    } finally {
      setSavingCleanText(false);
    }
  };

  const handleSelectTopic = async (item: ItemRow, topic: TopicRow | null) => {
    const nextTopicId = topic ? topic.id : null;
    if (item.topic_id === nextTopicId) return;
    const prev = items;
    setItems((curr) =>
      curr.map((x) => (x.id === item.id ? { ...x, topic_id: nextTopicId } : x))
    );
    try {
      await moveItemToTopic({
        itemId: item.id,
        itemType: item.type,
        previousTopicId: item.topic_id,
        nextTopicId,
      });
    } catch {
      setItems(prev);
    }
  };

  const handleSaveReminder = async (itemId: string, reminderAt: string | null) => {
    if (!user) return;
    const prevItems = items;
    setItems((curr) =>
      curr.map((x) => (x.id === itemId ? { ...x, reminder_at: reminderAt } : x))
    );
    try {
      await updateItemReminder(itemId, user.id, reminderAt);
    } catch {
      setItems(prevItems);
    }
  };

  // Auto-schedule any voice-extracted reminders if permission is already granted
  useEffect(() => {
    for (const item of items) {
      if (item.reminder_at && new Date(item.reminder_at).getTime() > Date.now()) {
        scheduleItemReminder({
          itemId: item.id,
          noteId: item.note_id ?? note?.id ?? '',
          itemText: item.text,
          fireAt: new Date(item.reminder_at),
        }).catch(() => {});
      }
    }
  }, [items]);

  const handleHighlightQuote = (quote: string | null) => {
    if (!quote) return;
    setExpandedText(true);
    setHighlightedQuote((prev) => (prev === quote ? null : quote));
    scrollViewRef.current?.scrollTo({
      y: Math.max(0, inYourWordsY.current - spacing.md),
      animated: true,
    });
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Pressable
            onPress={navigateBackOrHome}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Back to notes"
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

  if (error || !note) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Pressable
            onPress={navigateBackOrHome}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Back to notes"
          >
            <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={1.5} />
          </Pressable>
        </View>
        <View style={styles.center}>
          <Text style={styles.errorText}>{error ?? 'Note not found.'}</Text>
        </View>
      </SafeAreaView>
    );
  }

  const canTruncate = note.clean_text.length > 260;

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
            accessibilityLabel="Back to notes"
          >
            <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={1.5} />
          </Pressable>

          {!sortedMode ? (
            <>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {note.title}
              </Text>
              <Pressable
                onPress={() => setNoteCardCollapsed((prev) => !prev)}
                style={styles.backButton}
                accessibilityRole="button"
                accessibilityLabel={
                  noteCardCollapsed ? 'Expand note details' : 'Collapse note details'
                }
              >
                {noteCardCollapsed ? (
                  <ChevronDown size={20} color={colors.textPrimary} strokeWidth={1.5} />
                ) : (
                  <ChevronUp size={20} color={colors.textPrimary} strokeWidth={1.5} />
                )}
              </Pressable>
            </>
          ) : null}
        </View>

        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {!noteCardCollapsed ? (
            <>
              <Text style={styles.dateCaption} maxFontSizeMultiplier={1.3}>
                {formatFullDateTime(note.recorded_at)}
              </Text>

              {editingTitle ? (
                <TextInput
                  value={titleDraft}
                  onChangeText={setTitleDraft}
                  onBlur={handleSaveTitle}
                  onSubmitEditing={handleSaveTitle}
                  autoFocus
                  returnKeyType="done"
                  style={styles.titleInput}
                  accessibilityLabel="Note title"
                />
              ) : (
                <Pressable
                  onPress={() => setEditingTitle(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit title: ${note.title}`}
                >
                  <Text style={[styles.title, sortedMode && styles.titleWithSavedAs]} maxFontSizeMultiplier={1.4}>
                    {note.title}
                  </Text>
                </Pressable>
              )}

              {sortedMode ? (
                <Text style={styles.savedAsCaption} maxFontSizeMultiplier={1.3}>
                  {formatSavedAsLine(items)}
                </Text>
              ) : null}
            </>
          ) : null}

          {/* Connection area */}
          {checkingConnections ? (
            <View style={styles.connectionArea}>
              <Text style={styles.checkingText}>Checking earlier notes…</Text>
            </View>
          ) : connections.length > 0 ? (
            <View style={styles.connectionArea}>
              {connections.map((conn) => (
                <ConnectionCard
                  key={conn.id}
                  connection={conn}
                  newNoteRecordedAt={note.recorded_at}
                  onRespond={handleConnectionResponse}
                />
              ))}
            </View>
          ) : null}

          {!noteCardCollapsed ? (
            <>

          {/* In your words */}
          <View
            style={styles.section}
            onLayout={(e) => {
              inYourWordsY.current = e.nativeEvent.layout.y;
            }}
          >
            <Text style={styles.sectionLabel}>In your words</Text>
            {editingCleanText ? (
              <View style={styles.cleanEditBox}>
                <TextInput
                  value={cleanTextDraft}
                  onChangeText={setCleanTextDraft}
                  multiline
                  autoFocus
                  style={styles.cleanTextInput}
                  accessibilityLabel="Edit note text"
                />
                <View style={styles.cleanEditActions}>
                  <Pressable
                    onPress={() => {
                      setCleanTextDraft(note.clean_text);
                      setEditingCleanText(false);
                    }}
                    disabled={savingCleanText}
                    style={styles.cleanCancelButton}
                    accessibilityRole="button"
                    accessibilityLabel="Cancel editing"
                  >
                    <Text style={styles.cleanCancelText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    onPress={handleSaveCleanText}
                    disabled={savingCleanText}
                    style={styles.cleanSaveButton}
                    accessibilityRole="button"
                    accessibilityLabel="Save note text"
                  >
                    <Text style={styles.cleanSaveText}>
                      {savingCleanText ? 'Saving…' : 'Save'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <>
                <Pressable
                  onPress={() => {
                    setCleanTextDraft(note.clean_text);
                    setEditingCleanText(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Tap to edit your words"
                >
                  {expandedText || !canTruncate ? (
                    renderHighlightedText(note.clean_text, highlightedQuote)
                  ) : (
                    <Text style={styles.readingText} numberOfLines={sortedMode ? 5 : 6}>
                      {note.clean_text}
                    </Text>
                  )}
                </Pressable>
                {canTruncate ? (
                  <Pressable
                    onPress={() => setExpandedText((prev) => !prev)}
                    style={styles.inlineLinkButton}
                    accessibilityRole="button"
                    accessibilityLabel={expandedText ? 'Show less' : 'Read all'}
                  >
                    <Text style={styles.inlineLinkText}>
                      {expandedText ? 'Show less' : 'Read all'}
                    </Text>
                  </Pressable>
                ) : null}
              </>
            )}
          </View>

          {/* Sorted for you / Pulled out */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>
              {sortedMode ? 'Sorted for you' : 'Pulled out'}
            </Text>
            {items.length === 0 ? (
              <Text style={styles.emptyItemsText}>
                Nothing specific pulled out from this note.
              </Text>
            ) : sortedMode ? (
              <View style={styles.itemsCard}>
                {items.map((item, idx) => {
                  const isEditing = editingItemId === item.id;
                  const isQuoteHighlighted =
                    Boolean(item.source_quote) &&
                    highlightedQuote === item.source_quote;

                  return (
                    <View key={item.id}>
                      {idx > 0 ? <View style={styles.divider} /> : null}
                      <Pressable
                        onPress={() => handleStartEditItem(item)}
                        onLongPress={() => handleDeleteItem(item)}
                        style={styles.itemRow}
                        accessibilityRole="button"
                        accessibilityLabel={`${item.text}. Tap to edit, long press to delete.`}
                      >
                        <View style={styles.itemLeft}>
                          {isEditing ? (
                            <TextInput
                              value={itemDraft}
                              onChangeText={setItemDraft}
                              onBlur={() => handleSaveItem(item)}
                              onSubmitEditing={() => handleSaveItem(item)}
                              autoFocus
                              multiline
                              returnKeyType="done"
                              blurOnSubmit
                              style={styles.itemInput}
                            />
                          ) : (
                            <Text
                              style={[
                                styles.itemText,
                                item.status === 'done' && styles.itemTextDone,
                              ]}
                            >
                              {item.text}
                            </Text>
                          )}
                          <Pressable
                            onPress={() => setChangeTypeItem(item)}
                            style={styles.typePill}
                            accessibilityRole="button"
                            accessibilityLabel={`Type: ${ITEM_TYPE_LABEL[item.type]}. Tap to change.`}
                          >
                            <Text style={styles.typePillText}>
                              {ITEM_TYPE_LABEL[item.type]}
                            </Text>
                          </Pressable>
                        </View>

                        <View style={styles.itemActions}>
                          {item.source_quote ? (
                            <Pressable
                              onPress={() => handleHighlightQuote(item.source_quote)}
                              style={[
                                styles.iconAction,
                                isQuoteHighlighted && styles.iconActionActive,
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel="Show source sentence"
                              hitSlop={6}
                            >
                              <Quote
                                size={16}
                                color={
                                  isQuoteHighlighted
                                    ? colors.accentText
                                    : colors.textSecondary
                                }
                                strokeWidth={1.5}
                              />
                            </Pressable>
                          ) : null}

                          {item.type !== 'note' ? (
                            <Pressable
                              onPress={() => setReminderItem(item)}
                              style={styles.iconAction}
                              accessibilityRole="button"
                              accessibilityLabel={
                                item.reminder_at
                                  ? `Reminder set for ${formatReminderLabel(item.reminder_at)}`
                                  : 'Set reminder'
                              }
                              hitSlop={6}
                            >
                              <Bell
                                size={16}
                                color={
                                  item.reminder_at
                                    ? colors.textPrimary
                                    : colors.textSecondary
                                }
                                strokeWidth={item.reminder_at ? 2 : 1.5}
                              />
                            </Pressable>
                          ) : null}

                          <Pressable
                            onPress={() => setMoveTopicItem(item)}
                            style={styles.iconAction}
                            accessibilityRole="button"
                            accessibilityLabel="Move to topic"
                            hitSlop={6}
                          >
                            <Folder
                              size={16}
                              color={
                                item.topic_id ? colors.textPrimary : colors.textSecondary
                              }
                              strokeWidth={item.topic_id ? 2 : 1.5}
                            />
                          </Pressable>
                        </View>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            ) : (
              <View style={styles.groupsStack}>
                {groupedItems.map((group) => (
                  <View key={group.type} style={styles.groupBlock}>
                    <Text style={styles.groupLabel}>{group.label}</Text>
                    <View style={styles.itemsCard}>
                      {group.items.map((item, idx) => {
                        const isEditing = editingItemId === item.id;
                        const isFocusedFromLink = highlightItemId === item.id;
                        const isQuoteHighlighted =
                          Boolean(item.source_quote) &&
                          highlightedQuote === item.source_quote;

                        return (
                          <View key={item.id}>
                            {idx > 0 ? <View style={styles.divider} /> : null}
                            <Pressable
                              onPress={() => handleStartEditItem(item)}
                              onLongPress={() => handleDeleteItem(item)}
                              style={[
                                styles.itemRow,
                                isFocusedFromLink && styles.itemRowFocused,
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel={`${item.text}. Tap to edit, long press to delete.`}
                            >
                              <View style={styles.itemLeft}>
                                {isEditing ? (
                                  <TextInput
                                    value={itemDraft}
                                    onChangeText={setItemDraft}
                                    onBlur={() => handleSaveItem(item)}
                                    onSubmitEditing={() => handleSaveItem(item)}
                                    autoFocus
                                    multiline
                                    returnKeyType="done"
                                    blurOnSubmit
                                    style={styles.itemInput}
                                  />
                                ) : (
                                  <Text
                                    style={[
                                      styles.itemText,
                                      item.status === 'done' && styles.itemTextDone,
                                    ]}
                                  >
                                    {item.text}
                                  </Text>
                                )}
                                <Pressable
                                  onPress={() => setChangeTypeItem(item)}
                                  style={styles.typePill}
                                  accessibilityRole="button"
                                  accessibilityLabel={`Type: ${ITEM_TYPE_LABEL[item.type]}. Tap to change.`}
                                >
                                  <Text style={styles.typePillText}>
                                    {ITEM_TYPE_LABEL[item.type]}
                                  </Text>
                                </Pressable>
                              </View>

                              <View style={styles.itemActions}>
                                {item.source_quote ? (
                                  <Pressable
                                    onPress={() => handleHighlightQuote(item.source_quote)}
                                    style={[
                                      styles.iconAction,
                                      isQuoteHighlighted && styles.iconActionActive,
                                    ]}
                                    accessibilityRole="button"
                                    accessibilityLabel="Show source sentence"
                                    hitSlop={6}
                                  >
                                    <Quote
                                      size={16}
                                      color={
                                        isQuoteHighlighted
                                          ? colors.accentText
                                          : colors.textSecondary
                                      }
                                      strokeWidth={1.5}
                                    />
                                  </Pressable>
                                ) : null}

                                {item.type !== 'note' ? (
                                  <Pressable
                                    onPress={() => setReminderItem(item)}
                                    style={styles.iconAction}
                                    accessibilityRole="button"
                                    accessibilityLabel={
                                      item.reminder_at
                                        ? `Reminder set for ${formatReminderLabel(item.reminder_at)}`
                                        : 'Set reminder'
                                    }
                                    hitSlop={6}
                                  >
                                    <Bell
                                      size={16}
                                      color={
                                        item.reminder_at
                                          ? colors.textPrimary
                                          : colors.textSecondary
                                      }
                                      strokeWidth={item.reminder_at ? 2 : 1.5}
                                    />
                                  </Pressable>
                                ) : null}

                                <Pressable
                                  onPress={() => setMoveTopicItem(item)}
                                  style={styles.iconAction}
                                  accessibilityRole="button"
                                  accessibilityLabel="Move to topic"
                                  hitSlop={6}
                                >
                                  <Folder
                                    size={16}
                                    color={
                                      item.topic_id
                                        ? colors.textPrimary
                                        : colors.textSecondary
                                    }
                                    strokeWidth={item.topic_id ? 2 : 1.5}
                                  />
                                </Pressable>
                              </View>
                            </Pressable>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>

          {sortedMode ? (
            <View style={styles.sortedFooter}>
              <Pressable
                onPress={() => setSortedMode(false)}
                style={styles.askLinkButton}
                accessibilityRole="button"
                accessibilityLabel="Ask something about this"
              >
                <Text style={styles.askLinkText}>Ask something about this</Text>
              </Pressable>
              <Pressable
                onPress={navigateBackOrHome}
                style={styles.doneButton}
                accessibilityRole="button"
                accessibilityLabel="Done"
              >
                <Text style={styles.doneButtonText}>Done</Text>
              </Pressable>
            </View>
          ) : null}

              <View style={styles.footerSection}>
                <Pressable
                  onPress={() => setShowTranscript((prev) => !prev)}
                  style={styles.inlineLinkButton}
                  accessibilityRole="button"
                  accessibilityLabel="View original transcript"
                >
                  <Text style={styles.transcriptLink}>
                    {showTranscript ? 'Hide original transcript' : 'View original transcript'}
                  </Text>
                </Pressable>

                {showTranscript ? (
                  <View style={styles.transcriptCard}>
                    <Text style={styles.transcriptText}>{note.raw_transcript}</Text>
                  </View>
                ) : null}
              </View>
            </>
          ) : null}

          {!sortedMode ? (
            <View style={styles.chatSection}>
              <ChatMessageList
                messages={chatMessages}
                userId={user?.id ?? null}
                thinking={chatThinking}
                errorText={chatError}
                onRetry={
                  lastFailedMessage
                    ? () => handleSendNoteChat(lastFailedMessage, true)
                    : undefined
                }
                onSaveToLearn={handleOpenSaveToLearn}
              />
            </View>
          ) : null}
        </ScrollView>

        {!sortedMode ? (
          <View style={styles.bottomChatWrapper}>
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

            {chatMessages.length === 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.suggestionsRow}
              >
                {NOTE_SUGGESTIONS.map((chip) => (
                  <Pressable
                    key={chip}
                    onPress={() => handleSendNoteChat(chip)}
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
              value={chatDraft}
              onChangeText={setChatDraft}
              onSend={() => handleSendNoteChat()}
              placeholder="Ask about this note"
              disabled={chatThinking}
            />
          </View>
        ) : null}
      </KeyboardAvoidingView>

      <ReminderSheet
        visible={Boolean(reminderItem)}
        item={reminderItem}
        onClose={() => setReminderItem(null)}
        onSave={handleSaveReminder}
      />

      <ChangeTypeSheet
        visible={Boolean(changeTypeItem)}
        item={changeTypeItem}
        onClose={() => setChangeTypeItem(null)}
        onSelectType={handleSelectItemType}
      />

      <MoveToTopicSheet
        visible={Boolean(moveTopicItem)}
        item={moveTopicItem}
        userId={user?.id ?? null}
        onClose={() => setMoveTopicItem(null)}
        onSelectTopic={handleSelectTopic}
      />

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
  flex: {
    flex: 1,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.screenPadding,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    gap: spacing.xs,
  },
  headerTitle: {
    ...typography.bodyMedium,
    flex: 1,
    textAlign: 'center',
  },
  backButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    justifyContent: 'center',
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
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl,
  },
  dateCaption: {
    ...typography.caption,
    marginBottom: spacing.xs,
  },
  title: {
    ...typography.title,
    marginBottom: spacing.lg,
  },
  titleWithSavedAs: {
    marginBottom: spacing.xs,
  },
  savedAsCaption: {
    ...typography.caption,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
  },
  cleanEditBox: {
    gap: spacing.sm,
  },
  cleanTextInput: {
    ...typography.reading,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
    minHeight: 120,
    textAlignVertical: 'top',
  },
  cleanEditActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  cleanCancelButton: {
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
  },
  cleanCancelText: {
    ...typography.captionMedium,
    color: colors.textSecondary,
  },
  cleanSaveButton: {
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    justifyContent: 'center',
  },
  cleanSaveText: {
    ...typography.captionMedium,
    color: colors.accentText,
  },
  titleInput: {
    ...typography.title,
    marginBottom: spacing.lg,
    paddingVertical: 0,
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
  },
  connectionArea: {
    marginBottom: spacing.xl,
    gap: spacing.sm,
  },
  checkingText: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  section: {
    marginBottom: spacing.xl,
  },
  sectionLabel: {
    ...typography.captionMedium,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  readingText: {
    ...typography.reading,
  },
  highlightedQuote: {
    backgroundColor: colors.border,
    fontFamily: fonts.medium,
  },
  inlineLinkButton: {
    minHeight: layout.minTouchTarget,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  inlineLinkText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  emptyItemsText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  groupsStack: {
    gap: spacing.lg,
  },
  groupBlock: {
    gap: spacing.sm,
  },
  groupLabel: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  itemsCard: {
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    overflow: 'hidden',
  },
  divider: {
    height: layout.borderWidth,
    backgroundColor: colors.border,
    marginHorizontal: spacing.md,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.sm,
    minHeight: layout.minTouchTarget + 8,
  },
  itemRowFocused: {
    backgroundColor: colors.border,
  },
  itemLeft: {
    flex: 1,
    gap: spacing.xs,
    alignItems: 'flex-start',
  },
  itemText: {
    ...typography.body,
  },
  typePill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.pill,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
    minHeight: 26,
    justifyContent: 'center',
  },
  typePillText: {
    ...typography.caption,
    fontSize: 12,
    color: colors.textSecondary,
  },
  sortedFooter: {
    gap: spacing.sm,
    marginBottom: spacing.lg,
    alignItems: 'center',
  },
  askLinkButton: {
    minHeight: layout.minTouchTarget,
    justifyContent: 'center',
  },
  askLinkText: {
    ...typography.captionMedium,
    color: colors.textSecondary,
  },
  doneButton: {
    width: '100%',
    minHeight: layout.minTouchTarget + 8,
    borderRadius: radii.button,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneButtonText: {
    ...typography.bodyMedium,
    color: colors.accentText,
  },
  itemTextDone: {
    color: colors.textSecondary,
    textDecorationLine: 'line-through',
  },
  itemInput: {
    ...typography.body,
    flex: 1,
    paddingVertical: 0,
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  iconAction: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconActionActive: {
    backgroundColor: colors.accent,
  },
  footerSection: {
    paddingTop: spacing.sm,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
  },
  transcriptLink: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  transcriptCard: {
    marginTop: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
  },
  transcriptText: {
    ...typography.caption,
    color: colors.textSecondary,
    lineHeight: 20,
  },
  chatSection: {
    marginTop: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
  },
  bottomChatWrapper: {
    backgroundColor: colors.background,
  },
  suggestionsRow: {
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.xs,
    gap: spacing.sm,
  },
  suggestionChip: {
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  suggestionChipText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.75,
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
