import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Check, Plus } from 'lucide-react-native';

import { createTopic, fetchAllTopics } from '@/lib/topics';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import type { ItemRow, TopicRow } from '@/types/database';

interface MoveToTopicSheetProps {
  visible: boolean;
  item: ItemRow | null;
  userId: string | null;
  onClose: () => void;
  onSelectTopic: (item: ItemRow, topic: TopicRow | null) => void;
}

export function MoveToTopicSheet({
  visible,
  item,
  userId,
  onClose,
  onSelectTopic,
}: MoveToTopicSheetProps) {
  const [topics, setTopics] = useState<TopicRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!visible || !userId) return;
    setNewName('');
    setLoading(true);
    fetchAllTopics(userId)
      .then((list) => setTopics(list))
      .catch(() => setTopics([]))
      .finally(() => setLoading(false));
  }, [visible, userId]);

  if (!item) return null;

  const handleCreateAndMove = async () => {
    const trimmed = newName.trim();
    if (!trimmed || !userId || creating) return;
    setCreating(true);
    try {
      const created = await createTopic(userId, trimmed);
      onSelectTopic(item, created);
      onClose();
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropTouch} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <Text style={styles.title}>Move to topic</Text>
          <Text style={styles.itemPreview} numberOfLines={2}>
            {item.text}
          </Text>

          <View style={styles.createRow}>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              placeholder="New topic name"
              placeholderTextColor={colors.textTertiary}
              returnKeyType="done"
              onSubmitEditing={handleCreateAndMove}
              style={styles.createInput}
              accessibilityLabel="New topic name"
            />
            <Pressable
              onPress={handleCreateAndMove}
              disabled={!newName.trim() || creating}
              style={[
                styles.createButton,
                (!newName.trim() || creating) && styles.disabled,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Create topic"
            >
              {creating ? (
                <ActivityIndicator size="small" color={colors.accentText} />
              ) : (
                <Plus size={18} color={colors.accentText} strokeWidth={1.75} />
              )}
            </Pressable>
          </View>

          {loading ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="small" color={colors.textSecondary} />
            </View>
          ) : (
            <ScrollView
              style={styles.listScroll}
              showsVerticalScrollIndicator={false}
            >
              <Pressable
                onPress={() => {
                  onSelectTopic(item, null);
                  onClose();
                }}
                style={[
                  styles.optionRow,
                  item.topic_id === null && styles.optionRowSelected,
                ]}
                accessibilityRole="radio"
                accessibilityState={{ checked: item.topic_id === null }}
                accessibilityLabel="None"
              >
                <Text style={styles.optionText}>None</Text>
                {item.topic_id === null ? (
                  <Check size={18} color={colors.textPrimary} strokeWidth={1.75} />
                ) : null}
              </Pressable>

              {topics.map((topic) => {
                const selected = item.topic_id === topic.id;
                return (
                  <Pressable
                    key={topic.id}
                    onPress={() => {
                      onSelectTopic(item, topic);
                      onClose();
                    }}
                    style={[
                      styles.optionRow,
                      selected && styles.optionRowSelected,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={topic.name}
                  >
                    <Text style={styles.optionText}>{topic.name}</Text>
                    {selected ? (
                      <Check size={18} color={colors.textPrimary} strokeWidth={1.75} />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 10, 10, 0.35)',
    justifyContent: 'flex-end',
  },
  backdropTouch: {
    flex: 1,
  },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: radii.card + 4,
    borderTopRightRadius: radii.card + 4,
    paddingHorizontal: spacing.screenPadding,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
    borderTopWidth: layout.borderWidth,
    borderColor: colors.border,
    maxHeight: '75%',
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginBottom: spacing.md,
  },
  title: {
    ...typography.heading,
    marginBottom: spacing.xs,
  },
  itemPreview: {
    ...typography.caption,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  createRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  createInput: {
    flex: 1,
    ...typography.body,
    minHeight: layout.minTouchTarget,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    color: colors.textPrimary,
  },
  createButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.4,
  },
  loadingBox: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  listScroll: {
    maxHeight: 280,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: layout.minTouchTarget + 4,
    paddingHorizontal: spacing.md,
    borderRadius: radii.card,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    marginBottom: spacing.sm,
  },
  optionRowSelected: {
    backgroundColor: colors.surface,
    borderColor: colors.textPrimary,
  },
  optionText: {
    ...typography.body,
    color: colors.textPrimary,
  },
});
