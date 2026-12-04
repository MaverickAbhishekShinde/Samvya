import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Network from 'expo-network';
import { router, useFocusEffect } from 'expo-router';
import { ChevronDown, ChevronRight, Mic, Settings } from 'lucide-react-native';

import { SwipeableSavedRow } from '@/components/SwipeableSavedRow';
import { useAuth } from '@/contexts/AuthContext';
import {
  fetchSavedItems,
  fetchUserNotes,
  updateItemStatus,
  type NoteListItem,
  type SavedItemRow,
} from '@/lib/notes';
import { cancelItemReminder } from '@/lib/reminders';
import {
  deleteLocalRecordingFile,
  enqueuePendingRecording,
  getActiveRecordingMarker,
  getPendingRecordings,
  localFileExistsWithData,
  removePendingRecording,
  saveRecordingToPendingDir,
  setActiveRecordingMarker,
  updatePendingRecording,
  type PendingRecording,
} from '@/lib/pendingRecordings';
import { processRecordingWithBackend } from '@/lib/processNote';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { formatDayHeader, formatRelativeTime } from '@/utils/dates';

type Segment = 'notes' | 'saved';

interface NoteSection {
  title: string;
  data: NoteListItem[];
}

function formatItemCounts(counts: NoteListItem['counts']): string | null {
  const parts: string[] = [];
  if (counts.learned > 0) parts.push(`${counts.learned} learned`);
  if (counts.question > 0) {
    parts.push(`${counts.question} ${counts.question === 1 ? 'question' : 'questions'}`);
  }
  if (counts.to_learn > 0) parts.push(`${counts.to_learn} to learn`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export default function HomeScreen() {
  const { user } = useAuth();
  const [segment, setSegment] = useState<Segment>('notes');
  const [notes, setNotes] = useState<NoteListItem[]>([]);
  const [savedItems, setSavedItems] = useState<SavedItemRow[]>([]);
  const [doneExpanded, setDoneExpanded] = useState(false);
  const [pending, setPending] = useState<PendingRecording[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      setError(null);

      try {
        const localPending = await getPendingRecordings();
        setPending(localPending);

        if (user) {
          const [notesData, savedData] = await Promise.all([
            fetchUserNotes(user.id),
            fetchSavedItems(user.id),
          ]);
          setNotes(notesData);
          setSavedItems(savedData);
        } else {
          setNotes([]);
          setSavedItems([]);
        }
      } catch {
        setError('Could not load notes. Pull down to try again.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user]
  );

  // Check for interrupted recording on mount
  useEffect(() => {
    let active = true;
    (async () => {
      const marker = await getActiveRecordingMarker();
      if (!active || !marker) return;
      await setActiveRecordingMarker(null);

      if (marker.fileUri && localFileExistsWithData(marker.fileUri)) {
        const recoveredUri = marker.fileUri;
        Alert.alert(
          'Unfinished recording found',
          'The app closed while you were recording. Would you like to process it?',
          [
            {
              text: 'Discard',
              style: 'destructive',
              onPress: () => deleteLocalRecordingFile(recoveredUri),
            },
            {
              text: 'Process',
              onPress: async () => {
                const pendingId = `${Date.now()}-rec`;
                const persistedUri = await saveRecordingToPendingDir(recoveredUri, pendingId);
                const net = await Network.getNetworkStateAsync();
                const isOnline = Boolean(
                  net.isConnected && net.isInternetReachable !== false
                );
                await enqueuePendingRecording({
                  id: pendingId,
                  fileUri: persistedUri,
                  recordedAt: marker.startedAt,
                  durationSec: 0,
                  status: isOnline ? 'processing' : 'waiting_connection',
                });
                if (isOnline) {
                  router.push({ pathname: '/processing', params: { pendingId } });
                } else {
                  loadData(false);
                }
              },
            },
          ]
        );
      }
    })();

    return () => {
      active = false;
    };
  }, [loadData]);

  useFocusEffect(
    useCallback(() => {
      loadData(false);
    }, [loadData])
  );

  // Auto-retry waiting recordings when internet connection returns
  useEffect(() => {
    if (!user) return;
    let processingQueue = false;

    const retryWaiting = async () => {
      if (processingQueue) return;
      processingQueue = true;
      try {
        const list = await getPendingRecordings();
        const waiting = list.filter((x) => x.status === 'waiting_connection');
        if (waiting.length === 0) return;

        const net = await Network.getNetworkStateAsync();
        if (!net.isConnected || net.isInternetReachable === false) return;

        for (const item of waiting) {
          await updatePendingRecording(item.id, { status: 'processing' });
          const outcome = await processRecordingWithBackend(item);
          if (outcome.kind === 'success' || outcome.kind === 'no_speech') {
            await removePendingRecording(item.id);
          } else if (outcome.kind === 'unauthorized') {
            await updatePendingRecording(item.id, { status: 'waiting_connection' });
            break;
          } else {
            await updatePendingRecording(item.id, {
              status: 'failed',
              errorMessage:
                outcome.kind === 'ai_not_configured'
                  ? "AI isn't set up yet"
                  : outcome.message,
            });
          }
        }
        loadData(false);
      } finally {
        processingQueue = false;
      }
    };

    retryWaiting();
    const sub = Network.addNetworkStateListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) {
        retryWaiting();
      }
    });

    return () => {
      sub.remove();
    };
  }, [user, loadData]);

  const sections = useMemo<NoteSection[]>(() => {
    const grouped = new Map<string, NoteListItem[]>();
    for (const note of notes) {
      const day = formatDayHeader(note.recorded_at);
      const existing = grouped.get(day);
      if (existing) {
        existing.push(note);
      } else {
        grouped.set(day, [note]);
      }
    }
    return Array.from(grouped.entries()).map(([title, data]) => ({ title, data }));
  }, [notes]);

  const handleRetryPending = (item: PendingRecording) => {
    router.push({ pathname: '/processing', params: { pendingId: item.id } });
  };

  const handleDiscardPending = async (item: PendingRecording) => {
    await removePendingRecording(item.id);
    loadData(false);
  };

  const handleToggleSavedDone = async (item: SavedItemRow) => {
    const nextStatus = item.status === 'done' ? 'open' : 'done';
    const prev = savedItems;
    setSavedItems((curr) =>
      curr.map((x) => (x.id === item.id ? { ...x, status: nextStatus } : x))
    );
    try {
      if (nextStatus === 'done') {
        await cancelItemReminder(item.id);
      }
      await updateItemStatus(item.id, nextStatus);
    } catch {
      setSavedItems(prev);
    }
  };

  const openQuestions = useMemo(
    () => savedItems.filter((x) => x.type === 'question' && x.status === 'open'),
    [savedItems]
  );
  const openToLearn = useMemo(
    () => savedItems.filter((x) => x.type === 'to_learn' && x.status === 'open'),
    [savedItems]
  );
  const doneItems = useMemo(
    () => savedItems.filter((x) => x.status === 'done'),
    [savedItems]
  );

  const showEmpty = !loading && notes.length === 0 && pending.length === 0 && !error;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Text style={styles.title} maxFontSizeMultiplier={1.4}>
          Notes
        </Text>
        <Pressable
          onPress={() => router.push('/settings')}
          style={styles.iconButton}
          accessibilityRole="button"
          accessibilityLabel="Settings"
          hitSlop={8}
        >
          <Settings size={22} color={colors.textPrimary} strokeWidth={1.5} />
        </Pressable>
      </View>

      <View style={styles.segmentContainer} accessibilityRole="tablist">
        <Pressable
          onPress={() => setSegment('notes')}
          style={[styles.segmentButton, segment === 'notes' && styles.segmentButtonActive]}
          accessibilityRole="tab"
          accessibilityState={{ selected: segment === 'notes' }}
          accessibilityLabel="Notes"
        >
          <Text
            style={[styles.segmentText, segment === 'notes' && styles.segmentTextActive]}
            maxFontSizeMultiplier={1.3}
          >
            Notes
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setSegment('saved')}
          style={[styles.segmentButton, segment === 'saved' && styles.segmentButtonActive]}
          accessibilityRole="tab"
          accessibilityState={{ selected: segment === 'saved' }}
          accessibilityLabel="Saved"
        >
          <Text
            style={[styles.segmentText, segment === 'saved' && styles.segmentTextActive]}
            maxFontSizeMultiplier={1.3}
          >
            Saved
          </Text>
        </Pressable>
      </View>

      {segment === 'notes' ? (
        loading ? (
          <View style={styles.centerState}>
            <ActivityIndicator color={colors.textSecondary} size="small" />
          </View>
        ) : error && notes.length === 0 && pending.length === 0 ? (
          <View style={styles.centerState}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable
              onPress={() => loadData(true)}
              style={styles.retryButton}
              accessibilityRole="button"
              accessibilityLabel="Try again"
            >
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : showEmpty ? (
          <View style={styles.centerState}>
            <Text style={styles.emptyTitle} maxFontSizeMultiplier={1.4}>
              Say what's on your mind.
            </Text>
            <View style={styles.promptsList}>
              <Text style={styles.promptLine} maxFontSizeMultiplier={1.3}>
                I finally understand why…
              </Text>
              <Text style={styles.promptLine} maxFontSizeMultiplier={1.3}>
                I'm confused about…
              </Text>
              <Text style={styles.promptLine} maxFontSizeMultiplier={1.3}>
                I need to learn…
              </Text>
            </View>
          </View>
        ) : (
          <SectionList
            sections={sections}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            stickySectionHeadersEnabled={false}
            showsVerticalScrollIndicator={false}
            ListHeaderComponent={
              pending.length > 0 ? (
                <View style={styles.pendingList}>
                  {pending.map((item) => (
                    <View key={item.id} style={styles.noteCard}>
                      <View style={styles.noteCardHeader}>
                        <Text style={styles.noteTitle}>
                          {item.status === 'waiting_connection'
                            ? 'Waiting for connection'
                            : item.status === 'failed'
                              ? "Couldn't process this. Try again"
                              : 'Processing…'}
                        </Text>
                        <Text style={styles.noteTime}>
                          {formatRelativeTime(item.recordedAt)}
                        </Text>
                      </View>
                      {item.status === 'failed' || item.status === 'waiting_connection' ? (
                        <View style={styles.pendingActions}>
                          <Pressable
                            onPress={() => handleRetryPending(item)}
                            style={styles.pendingActionButton}
                            accessibilityRole="button"
                            accessibilityLabel="Retry processing"
                          >
                            <Text style={styles.pendingActionText}>Retry</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => handleDiscardPending(item)}
                            style={styles.pendingActionButton}
                            accessibilityRole="button"
                            accessibilityLabel="Discard recording"
                          >
                            <Text style={styles.pendingDiscardText}>Discard</Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                  ))}
                </View>
              ) : undefined
            }
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadData(true)}
                tintColor={colors.textSecondary}
              />
            }
            renderSectionHeader={({ section }) => (
              <Text style={styles.sectionHeader} maxFontSizeMultiplier={1.3}>
                {section.title}
              </Text>
            )}
            renderItem={({ item }) => {
              const countsText = formatItemCounts(item.counts);
              return (
                <Pressable
                  onPress={() => router.push(`/note/${item.id}`)}
                  style={({ pressed }) => [styles.noteCard, pressed && styles.noteCardPressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.title}, ${formatRelativeTime(item.recorded_at)}`}
                >
                  <View style={styles.noteCardHeader}>
                    <Text
                      style={styles.noteTitle}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.3}
                    >
                      {item.title}
                    </Text>
                    <Text style={styles.noteTime} maxFontSizeMultiplier={1.3}>
                      {formatRelativeTime(item.recorded_at)}
                    </Text>
                  </View>
                  <Text
                    style={styles.notePreview}
                    numberOfLines={2}
                    maxFontSizeMultiplier={1.3}
                  >
                    {item.clean_text}
                  </Text>
                  {countsText ? (
                    <Text style={styles.noteCounts} maxFontSizeMultiplier={1.3}>
                      {countsText}
                    </Text>
                  ) : null}
                </Pressable>
              );
            }}
          />
        )
      ) : loading ? (
        <View style={styles.centerState}>
          <ActivityIndicator color={colors.textSecondary} size="small" />
        </View>
      ) : savedItems.length === 0 ? (
        <View style={styles.centerState}>
          <Text style={styles.emptySubtitle} maxFontSizeMultiplier={1.4}>
            Questions and topics to learn later will appear here.
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadData(true)}
              tintColor={colors.textSecondary}
            />
          }
        >
          {openQuestions.length > 0 ? (
            <View style={styles.savedSection}>
              <Text style={styles.sectionHeader}>Questions</Text>
              {openQuestions.map((item) => (
                <SwipeableSavedRow
                  key={item.id}
                  item={item}
                  onPress={() =>
                    router.push({
                      pathname: '/note/[id]',
                      params: { id: item.note_id, highlightItemId: item.id },
                    })
                  }
                  onToggleDone={() => handleToggleSavedDone(item)}
                />
              ))}
            </View>
          ) : null}

          {openToLearn.length > 0 ? (
            <View style={styles.savedSection}>
              <Text style={styles.sectionHeader}>To learn later</Text>
              {openToLearn.map((item) => (
                <SwipeableSavedRow
                  key={item.id}
                  item={item}
                  onPress={() =>
                    router.push({
                      pathname: '/note/[id]',
                      params: { id: item.note_id, highlightItemId: item.id },
                    })
                  }
                  onToggleDone={() => handleToggleSavedDone(item)}
                />
              ))}
            </View>
          ) : null}

          {doneItems.length > 0 ? (
            <View style={styles.savedSection}>
              <Pressable
                onPress={() => setDoneExpanded((prev) => !prev)}
                style={styles.doneHeader}
                accessibilityRole="button"
                accessibilityLabel={`Done, ${doneItems.length} items`}
              >
                {doneExpanded ? (
                  <ChevronDown size={16} color={colors.textSecondary} strokeWidth={1.5} />
                ) : (
                  <ChevronRight size={16} color={colors.textSecondary} strokeWidth={1.5} />
                )}
                <Text style={styles.doneHeaderText}>Done ({doneItems.length})</Text>
              </Pressable>

              {doneExpanded
                ? doneItems.map((item) => (
                    <SwipeableSavedRow
                      key={item.id}
                      item={item}
                      onPress={() =>
                        router.push({
                          pathname: '/note/[id]',
                          params: { id: item.note_id, highlightItemId: item.id },
                        })
                      }
                      onToggleDone={() => handleToggleSavedDone(item)}
                    />
                  ))
                : null}
            </View>
          ) : null}
        </ScrollView>
      )}

      <View style={styles.micWrapper} pointerEvents="box-none">
        <Pressable
          onPress={() => router.push('/record')}
          style={({ pressed }) => [styles.micButton, pressed && styles.micButtonPressed]}
          accessibilityRole="button"
          accessibilityLabel="Record a note"
        >
          <Mic size={28} color={colors.accentText} strokeWidth={1.75} />
        </Pressable>
      </View>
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
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  title: {
    ...typography.title,
  },
  iconButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentContainer: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    padding: 4,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    marginBottom: spacing.sm,
  },
  segmentButton: {
    flex: 1,
    minHeight: layout.minTouchTarget - 8,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentButtonActive: {
    backgroundColor: colors.accent,
  },
  segmentText: {
    ...typography.captionMedium,
    color: colors.textSecondary,
  },
  segmentTextActive: {
    color: colors.accentText,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: layout.micButtonSize + spacing.xl,
  },
  emptyTitle: {
    ...typography.heading,
    textAlign: 'center',
    marginBottom: spacing.lg,
  },
  emptySubtitle: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: spacing.lg,
  },
  promptsList: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  promptLine: {
    ...typography.body,
    color: colors.textTertiary,
  },
  errorText: {
    ...typography.body,
    color: colors.error,
    textAlign: 'center',
    marginBottom: spacing.md,
  },
  retryButton: {
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  retryText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  listContent: {
    paddingTop: spacing.sm,
    paddingBottom: layout.micButtonSize + spacing.xxl + spacing.md,
  },
  savedSection: {
    marginBottom: spacing.sm,
  },
  doneHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: layout.minTouchTarget,
    marginTop: spacing.sm,
  },
  doneHeaderText: {
    ...typography.captionMedium,
    color: colors.textSecondary,
  },
  pendingList: {
    marginTop: spacing.sm,
  },
  pendingActions: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.xs,
  },
  pendingActionButton: {
    minHeight: layout.minTouchTarget - 10,
    justifyContent: 'center',
  },
  pendingActionText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  pendingDiscardText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  sectionHeader: {
    ...typography.captionMedium,
    color: colors.textSecondary,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  noteCard: {
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: spacing.xs,
  },
  noteCardPressed: {
    opacity: 0.75,
  },
  noteCardHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  noteTitle: {
    ...typography.bodyMedium,
    flex: 1,
  },
  noteTime: {
    ...typography.caption,
  },
  notePreview: {
    ...typography.body,
    color: colors.textSecondary,
  },
  noteCounts: {
    ...typography.caption,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
  micWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: spacing.xl,
    alignItems: 'center',
  },
  micButton: {
    width: layout.micButtonSize,
    height: layout.micButtonSize,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micButtonPressed: {
    opacity: 0.85,
  },
});
