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
import { router, useFocusEffect, type Href } from 'expo-router';
import {
  ChevronDown,
  ChevronRight,
  MessageSquare,
  Mic,
  Settings,
} from 'lucide-react-native';

import { DoubtSheet, type DoubtSheetItem } from '@/components/DoubtSheet';
import { SwipeableSavedRow } from '@/components/SwipeableSavedRow';
import { useAuth } from '@/contexts/AuthContext';
import { createScopedConversation } from '@/lib/chat';
import {
  fetchDoubtItems,
  fetchTopicsWithCounts,
  fetchUserNotes,
  markDoubtAskedNow,
  pickNextDoubtToAsk,
  reopenDoubt,
  resolveDoubt,
  type DoubtListItem,
  type NoteListItem,
  type TopicListItem,
} from '@/lib/notes';
import { supabase } from '@/lib/supabase';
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
import { colors, layout, radii, shadows, spacing, typography } from '@/theme/tokens';
import { formatDayHeader, formatRelativeTime } from '@/utils/dates';

type Segment = 'home' | 'topics';
type HomeFilter = 'all' | 'open_questions';

interface NoteSection {
  title: string;
  data: NoteListItem[];
}

const TAB_TITLES: Record<Segment, string> = {
  home: 'Home',
  topics: 'Topics',
};

function formatNoteCounts(counts: NoteListItem['counts']): string | null {
  const parts: string[] = [];
  if (counts.note > 0) parts.push(`${counts.note} ${counts.note === 1 ? 'note' : 'notes'}`);
  if (counts.doubt > 0) parts.push(`${counts.doubt} ${counts.doubt === 1 ? 'doubt' : 'doubts'}`);
  if (counts.todo > 0) parts.push(`${counts.todo} to learn`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function formatTopicCounts(topic: TopicListItem): string {
  const noteLabel = topic.noteCount === 1 ? 'note' : 'notes';
  const doubtLabel = topic.doubtCount === 1 ? 'doubt' : 'doubts';
  return `${topic.noteCount} ${noteLabel} · ${topic.doubtCount} ${doubtLabel}`;
}

export default function HomeScreen() {
  const { user } = useAuth();
  const [segment, setSegment] = useState<Segment>('home');
  const [homeFilter, setHomeFilter] = useState<HomeFilter>('all');
  const [notes, setNotes] = useState<NoteListItem[]>([]);
  const [topics, setTopics] = useState<TopicListItem[]>([]);
  const [doubts, setDoubts] = useState<DoubtListItem[]>([]);
  const [answeredExpanded, setAnsweredExpanded] = useState(false);
  const [selectedDoubt, setSelectedDoubt] = useState<DoubtSheetItem | null>(null);
  const [pending, setPending] = useState<PendingRecording[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      setError(null);

      try {
        const rawPending = await getPendingRecordings();
        const nowMs = Date.now();
        const cleanedPending: PendingRecording[] = [];
        for (const item of rawPending) {
          if (!localFileExistsWithData(item.fileUri)) {
            await removePendingRecording(item.id);
            continue;
          }
          // If a recording has been stuck in 'processing' while back on Home, mark it retryable
          if (
            item.status === 'processing' &&
            nowMs - new Date(item.recordedAt).getTime() > 45_000
          ) {
            const updated = { ...item, status: 'failed' as const };
            await updatePendingRecording(item.id, { status: 'failed' });
            cleanedPending.push(updated);
          } else {
            cleanedPending.push(item);
          }
        }
        setPending(cleanedPending);

        if (user) {
          const [notesData, topicsData, doubtsData] = await Promise.all([
            fetchUserNotes(user.id),
            fetchTopicsWithCounts(user.id),
            fetchDoubtItems(user.id),
          ]);
          setNotes(notesData);
          setTopics(topicsData);
          setDoubts(doubtsData);
        } else {
          setNotes([]);
          setTopics([]);
          setDoubts([]);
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
                const persistedUri = await saveRecordingToPendingDir(
                  recoveredUri,
                  pendingId
                );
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
          } else if (outcome.kind === 'ask_intent') {
            await updatePendingRecording(item.id, {
              status: 'ask_intent',
              askTranscript: outcome.transcript,
            });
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

  const openDoubts = useMemo(
    () => doubts.filter((x) => x.status === 'open'),
    [doubts]
  );
  const answeredDoubts = useMemo(
    () => doubts.filter((x) => x.status === 'done'),
    [doubts]
  );

  const handleToggleDoubtDone = async (item: { id: string; status: string }) => {
    if (!user) return;
    const nextStatus = item.status === 'done' ? 'open' : 'done';
    const prev = doubts;
    const nowIso = new Date().toISOString();
    setDoubts((curr) =>
      curr.map((x) =>
        x.id === item.id
          ? {
              ...x,
              status: nextStatus,
              answered_at: nextStatus === 'done' ? nowIso : null,
              resolved_via: nextStatus === 'done' ? 'manual' : null,
            }
          : x
      )
    );
    try {
      if (nextStatus === 'done') {
        await cancelItemReminder(item.id);
        await resolveDoubt({ itemId: item.id, userId: user.id, via: 'manual' });
      } else {
        await reopenDoubt(item.id);
      }
    } catch {
      setDoubts(prev);
    }
  };

  const handleTalkDoubtThrough = async (doubt: DoubtSheetItem) => {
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
  };

  const handleAskNowFromCaption = async () => {
    if (!user) return;
    const target = pickNextDoubtToAsk(openDoubts);
    if (!target) return;
    try {
      await supabase.from('events').insert({
        user_id: user.id,
        name: 'doubt_asked_from_caption',
        props: { item_id: target.id },
      });
      await handleTalkDoubtThrough(target);
    } catch {
      Alert.alert('Could not open Ask. Try again.');
    }
  };

  const handleRetryPending = (item: PendingRecording) => {
    router.push({ pathname: '/processing', params: { pendingId: item.id } });
  };

  const handleDiscardPending = async (item: PendingRecording) => {
    await removePendingRecording(item.id);
    loadData(false);
  };

  const showEmptyNotes = !loading && notes.length === 0 && pending.length === 0 && !error;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Text style={styles.title} maxFontSizeMultiplier={1.4}>
          {TAB_TITLES[segment]}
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
        {(
          [
            { key: 'home', label: 'Home' },
            { key: 'topics', label: 'Topics' },
          ] as const
        ).map((tab) => {
          const active = segment === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setSegment(tab.key)}
              style={[styles.segmentButton, active && styles.segmentButtonActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={tab.label}
            >
              <Text
                style={[styles.segmentText, active && styles.segmentTextActive]}
                maxFontSizeMultiplier={1.2}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {segment === 'home' ? (
        <>
          <View style={styles.filterRow}>
            {(
              [
                { key: 'all', label: 'All' },
                { key: 'open_questions', label: 'Open questions' },
              ] as const
            ).map((chip) => {
              const active = homeFilter === chip.key;
              return (
                <Pressable
                  key={chip.key}
                  onPress={() => setHomeFilter(chip.key)}
                  style={[styles.filterChip, active && styles.filterChipActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={chip.label}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      active && styles.filterChipTextActive,
                    ]}
                  >
                    {chip.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {homeFilter === 'all' ? (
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
            ) : showEmptyNotes ? (
              <View style={styles.centerState}>
                <Text style={styles.emptyTitle} maxFontSizeMultiplier={1.4}>
                  What are you learning right now?
                </Text>
                <View style={styles.promptsList}>
                  <View style={styles.promptPill}>
                    <Text style={styles.promptLine} maxFontSizeMultiplier={1.3}>
                      “I finally understand why…”
                    </Text>
                  </View>
                  <View style={styles.promptPill}>
                    <Text style={styles.promptLine} maxFontSizeMultiplier={1.3}>
                      “I'm confused about…”
                    </Text>
                  </View>
                  <View style={styles.promptPill}>
                    <Text style={styles.promptLine} maxFontSizeMultiplier={1.3}>
                      “I need to learn…”
                    </Text>
                  </View>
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
                  openDoubts.length > 0 || pending.length > 0 ? (
                    <View>
                      {openDoubts.length > 0 ? (
                        <View style={styles.openQuestionsBannerRow}>
                          <Pressable
                            onPress={() => setHomeFilter('open_questions')}
                            style={styles.openQuestionsBanner}
                            accessibilityRole="button"
                            accessibilityLabel={`${openDoubts.length} open ${openDoubts.length === 1 ? 'question' : 'questions'}`}
                          >
                            <Text style={styles.openQuestionsBannerText}>
                              {openDoubts.length} open{' '}
                              {openDoubts.length === 1 ? 'question' : 'questions'}
                            </Text>
                            <ChevronRight
                              size={15}
                              color={colors.textTertiary}
                              strokeWidth={1.5}
                            />
                          </Pressable>

                          <Pressable
                            onPress={handleAskNowFromCaption}
                            style={styles.askNowButton}
                            accessibilityRole="button"
                            accessibilityLabel="Ask now"
                          >
                            <Text style={styles.askNowText}>Ask now</Text>
                          </Pressable>
                        </View>
                      ) : null}

                      {pending.length > 0 ? (
                        <View style={styles.pendingList}>
                          {pending.map((item) => (
                            <View key={item.id} style={styles.noteCard}>
                              <View style={styles.noteCardHeader}>
                                <Text style={styles.noteTitle}>
                                  {item.status === 'ask_intent'
                                    ? 'That sounds like a question for Ask.'
                                    : item.status === 'waiting_connection'
                                      ? 'Waiting for connection'
                                      : item.status === 'failed'
                                        ? "Couldn't process this. Try again"
                                        : 'Processing…'}
                                </Text>
                                <Text style={styles.noteTime}>
                                  {formatRelativeTime(item.recordedAt)}
                                </Text>
                              </View>
                              {item.status === 'ask_intent' && item.askTranscript ? (
                                <>
                                  <Text style={styles.notePreview} numberOfLines={2}>
                                    “{item.askTranscript}”
                                  </Text>
                                  <View style={styles.pendingActions}>
                                    <Pressable
                                      onPress={async () => {
                                        const text = item.askTranscript ?? '';
                                        await removePendingRecording(item.id);
                                        loadData(false);
                                        router.push({
                                          pathname: '/ask' as never,
                                          params: { initialMessage: text },
                                        });
                                      }}
                                      style={styles.pendingActionButton}
                                      accessibilityRole="button"
                                      accessibilityLabel="Ask it"
                                    >
                                      <Text style={styles.pendingActionText}>Ask it</Text>
                                    </Pressable>
                                    <Pressable
                                      onPress={() =>
                                        router.push({
                                          pathname: '/processing',
                                          params: {
                                            pendingId: item.id,
                                            forceCapture: '1',
                                          },
                                        })
                                      }
                                      style={styles.pendingActionButton}
                                      accessibilityRole="button"
                                      accessibilityLabel="Save as note instead"
                                    >
                                      <Text style={styles.pendingDiscardText}>
                                        Save as note instead
                                      </Text>
                                    </Pressable>
                                  </View>
                                </>
                              ) : (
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
                                    <Text style={styles.pendingDiscardText}>
                                      Discard
                                    </Text>
                                  </Pressable>
                                </View>
                              )}
                            </View>
                          ))}
                        </View>
                      ) : null}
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
                  const countsText = formatNoteCounts(item.counts);
                  return (
                    <Pressable
                      onPress={() => router.push(`/note/${item.id}`)}
                      style={({ pressed }) => [
                        styles.noteCard,
                        pressed && styles.noteCardPressed,
                      ]}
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
                      <View style={styles.noteFooterRow}>
                        <Text style={styles.noteCounts} maxFontSizeMultiplier={1.3}>
                          {countsText ?? ''}
                        </Text>
                        <MessageSquare
                          size={15}
                          color={colors.textTertiary}
                          strokeWidth={1.5}
                        />
                      </View>
                    </Pressable>
                  );
                }}
              />
            )
          ) : loading ? (
            <View style={styles.centerState}>
              <ActivityIndicator color={colors.textSecondary} size="small" />
            </View>
          ) : doubts.length === 0 ? (
            <View style={styles.centerState}>
              <Text style={styles.emptySubtitle} maxFontSizeMultiplier={1.4}>
                Questions you ask will appear here.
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
              {openDoubts.map((item) => (
                <SwipeableSavedRow
                  key={item.id}
                  item={item}
                  onPress={() => setSelectedDoubt(item)}
                  onToggleDone={() => handleToggleDoubtDone(item)}
                />
              ))}

              {answeredDoubts.length > 0 ? (
                <View style={styles.savedSection}>
                  <Pressable
                    onPress={() => setAnsweredExpanded((prev) => !prev)}
                    style={styles.doneHeader}
                    accessibilityRole="button"
                    accessibilityLabel={`Answered, ${answeredDoubts.length} items`}
                  >
                    {answeredExpanded ? (
                      <ChevronDown
                        size={16}
                        color={colors.textSecondary}
                        strokeWidth={1.5}
                      />
                    ) : (
                      <ChevronRight
                        size={16}
                        color={colors.textSecondary}
                        strokeWidth={1.5}
                      />
                    )}
                    <Text style={styles.doneHeaderText}>
                      Answered ({answeredDoubts.length})
                    </Text>
                  </Pressable>

                  {answeredExpanded
                    ? answeredDoubts.map((item) => (
                        <SwipeableSavedRow
                          key={item.id}
                          item={item}
                          onPress={() => setSelectedDoubt(item)}
                          onToggleDone={() => handleToggleDoubtDone(item)}
                        />
                      ))
                    : null}
                </View>
              ) : null}
            </ScrollView>
          )}
        </>
      ) : loading ? (
        <View style={styles.centerState}>
          <ActivityIndicator color={colors.textSecondary} size="small" />
        </View>
      ) : topics.length === 0 ? (
        <View style={styles.centerState}>
          <Text style={styles.emptySubtitle} maxFontSizeMultiplier={1.4}>
            Topics you want to learn will appear here.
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
          {topics.map((topic) => {
            const countsText = formatTopicCounts(topic);
            const isNotStarted = topic.noteCount === 0 && topic.doubtCount === 0;
            return (
              <Pressable
                key={topic.id}
                onPress={() => router.push(`/topic/${topic.id}` as Href)}
                style={({ pressed }) => [styles.noteCard, pressed && styles.noteCardPressed]}
                accessibilityRole="button"
                accessibilityLabel={`${topic.name}, ${countsText}${isNotStarted ? ', Not started' : ''}`}
              >
                <Text style={styles.topicTitle} numberOfLines={1}>
                  {topic.name}
                </Text>
                <Text style={styles.noteCounts}>{countsText}</Text>
                {isNotStarted ? (
                  <Text style={styles.notStartedText}>Not started</Text>
                ) : null}
                <Text style={styles.noteTime}>
                  Last talked {formatRelativeTime(topic.last_activity_at)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      <View style={styles.bottomActionsRow} pointerEvents="box-none">
        <View style={styles.sideSlot} />
        <Pressable
          onPress={() => router.push('/record')}
          style={({ pressed }) => [styles.micButton, pressed && styles.micButtonPressed]}
          accessibilityRole="button"
          accessibilityLabel="Record a note"
        >
          <Mic size={28} color={colors.accentText} strokeWidth={1.75} />
        </Pressable>
        <View style={styles.sideSlot}>
          <Pressable
            onPress={() => router.push('/ask' as Href)}
            style={({ pressed }) => [
              styles.askPillButton,
              pressed && styles.noteCardPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Ask"
          >
            <Text style={styles.askPillText}>Ask</Text>
          </Pressable>
        </View>
      </View>
      <DoubtSheet
        visible={Boolean(selectedDoubt)}
        doubt={selectedDoubt}
        onClose={() => setSelectedDoubt(null)}
        onTalkItThrough={handleTalkDoubtThrough}
        onToggleAnswered={handleToggleDoubtDone}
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
    minHeight: layout.minTouchTarget - 4,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentButtonActive: {
    backgroundColor: colors.background,
    ...shadows.pill,
  },
  segmentText: {
    ...typography.captionMedium,
    color: colors.textSecondary,
  },
  segmentCount: {
    ...typography.caption,
    fontSize: 12,
    color: colors.textTertiary,
  },
  segmentTextActive: {
    color: colors.textPrimary,
  },
  filterRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  filterChip: {
    minHeight: layout.minTouchTarget - 6,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  filterChipText: {
    ...typography.captionMedium,
    color: colors.textSecondary,
  },
  filterChipTextActive: {
    color: colors.accentText,
  },
  openQuestionsBannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.background,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    marginBottom: spacing.sm,
    ...shadows.card,
  },
  openQuestionsBanner: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: layout.minTouchTarget - 6,
    paddingRight: spacing.sm,
  },
  openQuestionsBannerText: {
    ...typography.bodyMedium,
    fontSize: 15,
    color: colors.textPrimary,
  },
  askNowButton: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm + 4,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  askNowText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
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
  promptPill: {
    paddingHorizontal: spacing.md + 4,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.pill,
    backgroundColor: colors.background,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    ...shadows.pill,
  },
  promptLine: {
    ...typography.caption,
    fontSize: 14,
    color: colors.textSecondary,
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
    backgroundColor: colors.background,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: spacing.xs,
    ...shadows.card,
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
  topicTitle: {
    ...typography.heading,
    fontSize: 18,
    lineHeight: 24,
  },
  noteTime: {
    ...typography.caption,
  },
  notePreview: {
    ...typography.body,
    color: colors.textSecondary,
  },
  noteFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
  },
  noteCounts: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  notStartedText: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  bottomActionsRow: {
    position: 'absolute',
    left: spacing.screenPadding,
    right: spacing.screenPadding,
    bottom: spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sideSlot: {
    width: 84,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  micButton: {
    width: layout.micButtonSize,
    height: layout.micButtonSize,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.floating,
  },
  micButtonPressed: {
    opacity: 0.85,
  },
  askPillButton: {
    minHeight: 42,
    paddingHorizontal: spacing.md + 2,
    borderRadius: radii.pill,
    backgroundColor: colors.background,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.pill,
  },
  askPillText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
});
