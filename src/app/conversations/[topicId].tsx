import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  KeyboardAvoidingView,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';

import { ChatInputBar } from '@/components/ChatInputBar';
import { useAuth } from '@/contexts/AuthContext';
import {
  createScopedConversation,
  deleteConversation,
  fetchTopicConversationsWithPreview,
  renameConversation,
  type ConversationWithPreview,
} from '@/lib/chat';
import { supabase } from '@/lib/supabase';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/dates';
import { navigateBackOrHome } from '@/utils/navigation';

const ACTION_WIDTH = 136;

function SwipeableConversationRow({
  conv,
  onPress,
  onRename,
  onDelete,
}: {
  conv: ConversationWithPreview;
  onPress: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const translateX = useRef(new Animated.Value(0)).current;
  const isOpenRef = useRef(false);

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
        const next = Math.max(-ACTION_WIDTH - 12, Math.min(0, base + gesture.dx));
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

  return (
    <View style={styles.swipeWrapper}>
      <View style={styles.swipeActions}>
        <Pressable
          onPress={() => {
            snapTo(0);
            onRename();
          }}
          style={styles.renameAction}
          accessibilityRole="button"
          accessibilityLabel="Rename conversation"
        >
          <Text style={styles.renameActionText}>Rename</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            snapTo(0);
            onDelete();
          }}
          style={styles.deleteAction}
          accessibilityRole="button"
          accessibilityLabel="Delete conversation"
        >
          <Text style={styles.deleteActionText}>Delete</Text>
        </Pressable>
      </View>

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
          style={({ pressed }) => [styles.card, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={conv.title || 'Untitled conversation'}
        >
          <View style={styles.cardHeader}>
            <Text style={styles.convTitle} numberOfLines={1}>
              {conv.title || 'Untitled conversation'}
            </Text>
            <Text style={styles.convDate}>{formatRelativeTime(conv.updated_at)}</Text>
          </View>
          {conv.preview ? (
            <Text style={styles.convPreview} numberOfLines={1}>
              {conv.preview}
            </Text>
          ) : null}
        </Pressable>
      </Animated.View>
    </View>
  );
}

export default function ConversationsListScreen() {
  const { topicId } = useLocalSearchParams<{ topicId: string }>();
  const { user } = useAuth();

  const [topicName, setTopicName] = useState('Topic');
  const [conversations, setConversations] = useState<ConversationWithPreview[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [renamingConv, setRenamingConv] = useState<ConversationWithPreview | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const loadData = useCallback(async () => {
    if (!topicId || !user) {
      setLoading(false);
      return;
    }
    try {
      const [topicRes, list] = await Promise.all([
        supabase.from('topics').select('name').eq('id', topicId).maybeSingle(),
        fetchTopicConversationsWithPreview(user.id, topicId),
      ]);
      if (topicRes.data?.name) setTopicName(topicRes.data.name);
      setConversations(list);
    } finally {
      setLoading(false);
    }
  }, [topicId, user]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const handleConfirmRename = async () => {
    if (!renamingConv) return;
    const trimmed = renameDraft.trim();
    const targetId = renamingConv.id;
    setRenamingConv(null);
    if (!trimmed) return;

    setConversations((curr) =>
      curr.map((c) => (c.id === targetId ? { ...c, title: trimmed } : c))
    );
    await renameConversation(targetId, trimmed).catch(() => loadData());
  };

  const handleDelete = (conv: ConversationWithPreview) => {
    Alert.alert('Delete conversation?', conv.title || 'Untitled conversation', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setConversations((curr) => curr.filter((c) => c.id !== conv.id));
          await deleteConversation(conv.id).catch(() => loadData());
        },
      },
    ]);
  };

  const handleStartConversation = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !user || !topicId) return;
    setDraft('');
    const conv = await createScopedConversation({
      userId: user.id,
      scopeType: 'topic',
      scopeId: topicId,
    });
    router.push({
      pathname: '/chat/[id]' as never,
      params: { id: conv.id, initialMessage: trimmed },
    });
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
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={1.5} />
          </Pressable>
          <View style={styles.headerCenter}>
            <Text style={styles.scopeLabel} numberOfLines={1}>
              {topicName}
            </Text>
            <Text style={styles.headerTitle}>Conversations</Text>
          </View>
          <View style={styles.backButton} />
        </View>

        {renamingConv ? (
          <View style={styles.renameBar}>
            <TextInput
              value={renameDraft}
              onChangeText={setRenameDraft}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleConfirmRename}
              style={styles.renameInput}
              accessibilityLabel="Rename conversation"
            />
            <Pressable onPress={handleConfirmRename} style={styles.renameSave}>
              <Text style={styles.renameSaveText}>Save</Text>
            </Pressable>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.textSecondary} size="small" />
          </View>
        ) : conversations.length === 0 ? (
          <View style={styles.center}>
            <Text style={styles.emptyText}>
              No conversations yet. Ask something below.
            </Text>
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {conversations.map((conv) => (
              <SwipeableConversationRow
                key={conv.id}
                conv={conv}
                onPress={() => router.push(`/chat/${conv.id}` as Href)}
                onRename={() => {
                  setRenamingConv(conv);
                  setRenameDraft(conv.title || '');
                }}
                onDelete={() => handleDelete(conv)}
              />
            ))}
          </ScrollView>
        )}

        <ChatInputBar
          value={draft}
          onChangeText={setDraft}
          onSend={handleStartConversation}
          placeholder={`Ask about ${topicName}`}
        />
      </KeyboardAvoidingView>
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
  scopeLabel: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  headerTitle: {
    ...typography.bodyMedium,
  },
  renameBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.sm,
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
  },
  renameInput: {
    flex: 1,
    ...typography.body,
    minHeight: layout.minTouchTarget,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  renameSave: {
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    justifyContent: 'center',
  },
  renameSaveText: {
    ...typography.captionMedium,
    color: colors.accentText,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.screenPadding,
  },
  emptyText: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  listContent: {
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.md,
  },
  swipeWrapper: {
    position: 'relative',
    marginBottom: spacing.sm,
    borderRadius: radii.card,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  swipeActions: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: ACTION_WIDTH,
    flexDirection: 'row',
  },
  renameAction: {
    flex: 1,
    backgroundColor: colors.surface,
    borderLeftWidth: layout.borderWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameActionText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  deleteAction: {
    flex: 1,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteActionText: {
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
  },
  pressed: {
    opacity: 0.75,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  convTitle: {
    ...typography.bodyMedium,
    flex: 1,
  },
  convDate: {
    ...typography.caption,
  },
  convPreview: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
