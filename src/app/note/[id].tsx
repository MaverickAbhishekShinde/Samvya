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
import { ArrowLeft, Bell, Quote } from 'lucide-react-native';

import { ConnectionCard } from '@/components/ConnectionCard';
import { ReminderSheet } from '@/components/ReminderSheet';
import { useAuth } from '@/contexts/AuthContext';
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
  updateNoteTitle,
} from '@/lib/notes';
import { cancelItemReminder, formatReminderLabel, scheduleItemReminder } from '@/lib/reminders';
import { colors, fonts, layout, radii, spacing, typography } from '@/theme/tokens';
import type { ItemRow, ItemType, NoteRow } from '@/types/database';
import { formatFullDateTime } from '@/utils/dates';
import { navigateBackOrHome } from '@/utils/navigation';

const GROUP_META: { type: ItemType; label: string }[] = [
  { type: 'learned', label: 'Learned' },
  { type: 'question', label: 'Questions' },
  { type: 'to_learn', label: 'To learn later' },
];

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
  const { id, highlightItemId } = useLocalSearchParams<{
    id: string;
    highlightItemId?: string;
  }>();
  const { user } = useAuth();
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const inYourWordsY = useRef(0);

  const [note, setNote] = useState<NoteRow | null>(null);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [itemDraft, setItemDraft] = useState('');

  const [expandedText, setExpandedText] = useState(false);
  const [highlightedQuote, setHighlightedQuote] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [reminderItem, setReminderItem] = useState<ItemRow | null>(null);
  const [connections, setConnections] = useState<EnrichedConnection[]>([]);
  const [checkingConnections, setCheckingConnections] = useState(false);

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
          noteId: item.note_id,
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
        </View>

        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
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
              <Text style={styles.title} maxFontSizeMultiplier={1.4}>
                {note.title}
              </Text>
            </Pressable>
          )}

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

          {/* In your words */}
          <View
            style={styles.section}
            onLayout={(e) => {
              inYourWordsY.current = e.nativeEvent.layout.y;
            }}
          >
            <Text style={styles.sectionLabel}>In your words</Text>
            {expandedText || !canTruncate ? (
              renderHighlightedText(note.clean_text, highlightedQuote)
            ) : (
              <Text style={styles.readingText} numberOfLines={6}>
                {note.clean_text}
              </Text>
            )}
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
          </View>

          {/* Pulled out */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Pulled out</Text>
            {groupedItems.length === 0 ? (
              <Text style={styles.emptyItemsText}>
                Nothing specific pulled out from this note.
              </Text>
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

                                {item.type !== 'learned' ? (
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

          {/* Footer link: original transcript */}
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
        </ScrollView>
      </KeyboardAvoidingView>

      <ReminderSheet
        visible={Boolean(reminderItem)}
        item={reminderItem}
        onClose={() => setReminderItem(null)}
        onSave={handleSaveReminder}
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
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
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
  itemText: {
    ...typography.body,
    flex: 1,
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
});
