import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Check } from 'lucide-react-native';

import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import type { ItemRow, ItemType } from '@/types/database';

const TYPE_OPTIONS: { type: ItemType; title: string; subtitle: string }[] = [
  { type: 'note', title: 'Note', subtitle: 'Something you understood' },
  { type: 'doubt', title: 'Doubt', subtitle: 'A question you have' },
  { type: 'todo', title: 'To learn', subtitle: 'A topic to learn' },
];

export const ITEM_TYPE_LABEL: Record<ItemType, string> = {
  note: 'Note',
  doubt: 'Doubt',
  todo: 'To learn',
};

interface ChangeTypeSheetProps {
  visible: boolean;
  item: ItemRow | null;
  onClose: () => void;
  onSelectType: (item: ItemRow, nextType: ItemType) => void;
}

export function ChangeTypeSheet({
  visible,
  item,
  onClose,
  onSelectType,
}: ChangeTypeSheetProps) {
  if (!item) return null;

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
          <Text style={styles.itemPreview} numberOfLines={2}>
            {item.text}
          </Text>

          <View style={styles.optionsList}>
            {TYPE_OPTIONS.map((opt) => {
              const selected = item.type === opt.type;
              return (
                <Pressable
                  key={opt.type}
                  onPress={() => {
                    onSelectType(item, opt.type);
                    onClose();
                  }}
                  style={({ pressed }) => [
                    styles.optionRow,
                    selected && styles.optionRowSelected,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={`${opt.title}: ${opt.subtitle}`}
                >
                  <View style={styles.optionTextBlock}>
                    <Text style={styles.optionTitle}>{opt.title}</Text>
                    <Text style={styles.optionSubtitle}>{opt.subtitle}</Text>
                  </View>
                  {selected ? (
                    <Check size={18} color={colors.textPrimary} strokeWidth={1.75} />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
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
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginBottom: spacing.md,
  },
  itemPreview: {
    ...typography.body,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  optionsList: {
    gap: spacing.sm,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: layout.minTouchTarget + 12,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.card,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  optionRowSelected: {
    backgroundColor: colors.surface,
    borderColor: colors.textPrimary,
  },
  optionTextBlock: {
    flex: 1,
    gap: 2,
  },
  optionTitle: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  optionSubtitle: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.75,
  },
});
