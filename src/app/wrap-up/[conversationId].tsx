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
import { router, useLocalSearchParams } from 'expo-router';
import { Trash2 } from 'lucide-react-native';

import { ChangeTypeSheet, ITEM_TYPE_LABEL } from '@/components/ChangeTypeSheet';
import {
  commitConversationWrapUp,
  previewConversationWrapUp,
  type WrapUpItemDraft,
} from '@/lib/chat';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import type { ItemRow, ItemType } from '@/types/database';

export default function WrapUpScreen() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('Talk back note');
  const [cleanText, setCleanText] = useState('');
  const [items, setItems] = useState<WrapUpItemDraft[]>([]);
  const [changeTypeIdx, setChangeTypeIdx] = useState<number | null>(null);

  const runPreview = useCallback(async () => {
    if (!conversationId) {
      router.replace('/');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await previewConversationWrapUp(conversationId);
      if (!res.hasItems || res.items.length === 0) {
        router.replace('/');
        return;
      }
      setTitle(res.title);
      setCleanText(res.cleanText);
      setItems(res.items);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not wrap up conversation.'
      );
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    runPreview();
  }, [runPreview]);

  const handleDone = async () => {
    if (!conversationId || saving) return;
    if (items.length === 0) {
      router.replace('/');
      return;
    }
    setSaving(true);
    try {
      await commitConversationWrapUp({
        conversationId,
        title,
        cleanText,
        items,
      });
      router.replace('/');
    } catch {
      Alert.alert('Could not save items. Try again.');
      setSaving(false);
    }
  };

  const handleDelete = (index: number) => {
    setItems((curr) => curr.filter((_, idx) => idx !== index));
  };

  const selectedDraft =
    changeTypeIdx !== null && items[changeTypeIdx]
      ? ({
          id: String(changeTypeIdx),
          note_id: '',
          user_id: '',
          type: items[changeTypeIdx].type,
          text: items[changeTypeIdx].text,
          source_quote: items[changeTypeIdx].source_quote,
          status: 'open',
          reminder_at: null,
          edited_by_user: false,
          topic_id: items[changeTypeIdx].topic_id,
          study_suggestions: null,
          created_at: '',
        } satisfies ItemRow)
      : null;

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.center}>
          <ActivityIndicator color={colors.textSecondary} size="small" />
          <Text style={styles.loadingText}>Wrapping up…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (error) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.center}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={runPreview} style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>Retry</Text>
          </Pressable>
          <Pressable
            onPress={() => router.replace('/')}
            style={styles.dontSaveButton}
          >
            <Text style={styles.dontSaveText}>Don't save</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>Saved from this conversation</Text>
        <Text style={styles.subtitle}>{title}</Text>

        {items.length === 0 ? (
          <Text style={styles.emptyText}>No items left to save.</Text>
        ) : (
          <View style={styles.itemsCard}>
            {items.map((item, idx) => (
              <View key={`${item.text}-${idx}`}>
                {idx > 0 ? <View style={styles.divider} /> : null}
                <View style={styles.itemRow}>
                  <View style={styles.itemLeft}>
                    <Text style={styles.itemText}>{item.text}</Text>
                    <Pressable
                      onPress={() => setChangeTypeIdx(idx)}
                      style={styles.typePill}
                      accessibilityRole="button"
                      accessibilityLabel={`Type: ${ITEM_TYPE_LABEL[item.type]}. Tap to change.`}
                    >
                      <Text style={styles.typePillText}>
                        {ITEM_TYPE_LABEL[item.type]}
                      </Text>
                    </Pressable>
                  </View>

                  <Pressable
                    onPress={() => handleDelete(idx)}
                    style={styles.deleteButton}
                    accessibilityRole="button"
                    accessibilityLabel="Delete item"
                  >
                    <Trash2 size={18} color={colors.textSecondary} strokeWidth={1.5} />
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable
          onPress={handleDone}
          disabled={saving}
          style={({ pressed }) => [
            styles.primaryButton,
            (pressed || saving) && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Done"
        >
          {saving ? (
            <ActivityIndicator color={colors.accentText} size="small" />
          ) : (
            <Text style={styles.primaryButtonText}>Done</Text>
          )}
        </Pressable>

        <Pressable
          onPress={() => router.replace('/')}
          disabled={saving}
          style={styles.dontSaveButton}
          accessibilityRole="button"
          accessibilityLabel="Don't save"
        >
          <Text style={styles.dontSaveText}>Don't save</Text>
        </Pressable>
      </View>

      <ChangeTypeSheet
        visible={changeTypeIdx !== null}
        item={selectedDraft}
        onClose={() => setChangeTypeIdx(null)}
        onSelectType={(_item, nextType: ItemType) => {
          if (changeTypeIdx === null) return;
          setItems((curr) =>
            curr.map((x, idx) =>
              idx === changeTypeIdx ? { ...x, type: nextType } : x
            )
          );
        }}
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
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  loadingText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  errorText: {
    ...typography.body,
    color: colors.error,
    textAlign: 'center',
  },
  scrollContent: {
    paddingTop: spacing.xl,
    paddingBottom: spacing.xl,
    gap: spacing.md,
  },
  title: {
    ...typography.title,
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
  },
  emptyText: {
    ...typography.body,
    color: colors.textTertiary,
    marginTop: spacing.md,
  },
  itemsCard: {
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    overflow: 'hidden',
    marginTop: spacing.sm,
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
    padding: spacing.md,
    gap: spacing.sm,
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
    minHeight: 28,
    justifyContent: 'center',
  },
  typePillText: {
    ...typography.caption,
    fontSize: 12,
    color: colors.textSecondary,
  },
  deleteButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    paddingBottom: spacing.xl,
    gap: spacing.sm,
    alignItems: 'center',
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
  dontSaveButton: {
    minHeight: layout.minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  dontSaveText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.85,
  },
});
