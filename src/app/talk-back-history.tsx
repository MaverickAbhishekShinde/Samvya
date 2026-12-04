import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, type Href } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';

import { useAuth } from '@/contexts/AuthContext';
import {
  fetchTalkBackConversations,
  type ConversationWithPreview,
} from '@/lib/chat';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/dates';
import { navigateBackOrHome } from '@/utils/navigation';

export default function TalkBackHistoryScreen() {
  const { user } = useAuth();
  const [conversations, setConversations] = useState<ConversationWithPreview[]>([]);
  const [loading, setLoading] = useState(true);

  const loadList = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    try {
      const list = await fetchTalkBackConversations(user.id);
      setConversations(list);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      loadList();
    }, [loadList])
  );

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
        <Text style={styles.headerTitle}>Talk back history</Text>
        <View style={styles.backButton} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.textSecondary} size="small" />
        </View>
      ) : conversations.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.emptyText}>No Talk back conversations yet.</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        >
          {conversations.map((conv) => (
            <Pressable
              key={conv.id}
              onPress={() => router.push(`/chat/${conv.id}` as Href)}
              style={({ pressed }) => [styles.card, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={conv.title || 'Talk back session'}
            >
              <View style={styles.cardHeader}>
                <Text style={styles.convTitle} numberOfLines={1}>
                  {conv.title || 'Talk back session'}
                </Text>
                <Text style={styles.convDate}>
                  {formatRelativeTime(conv.updated_at)}
                </Text>
              </View>
              {conv.preview ? (
                <Text style={styles.convPreview} numberOfLines={1}>
                  {conv.preview}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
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
    gap: spacing.sm,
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
