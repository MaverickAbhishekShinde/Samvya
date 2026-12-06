import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { colors, layout, radii, spacing, typography } from '@/theme/tokens';

interface SaveToLearnSheetProps {
  visible: boolean;
  initialText: string;
  onClose: () => void;
  onSave: (text: string) => Promise<void>;
}

export function SaveToLearnSheet({
  visible,
  initialText,
  onClose,
  onSave,
}: SaveToLearnSheetProps) {
  const [text, setText] = useState(initialText);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setText(initialText);
      setSaving(false);
    }
  }, [visible, initialText]);

  const handleSave = async () => {
    const trimmed = text.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await onSave(trimmed);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.backdropTouch} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <Text style={styles.title}>Save to learn</Text>

          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Topic or concept to learn"
            placeholderTextColor={colors.textTertiary}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={handleSave}
            editable={!saving}
            style={styles.input}
            accessibilityLabel="Topic or concept to learn"
          />

          <View style={styles.actions}>
            <Pressable
              onPress={handleSave}
              disabled={!text.trim() || saving}
              style={({ pressed }) => [
                styles.primaryButton,
                (!text.trim() || saving || pressed) && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Save"
            >
              {saving ? (
                <ActivityIndicator color={colors.accentText} size="small" />
              ) : (
                <Text style={styles.primaryButtonText}>Save</Text>
              )}
            </Pressable>

            <Pressable
              onPress={onClose}
              disabled={saving}
              style={styles.cancelButton}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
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
    gap: spacing.md,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginBottom: spacing.xs,
  },
  title: {
    ...typography.heading,
  },
  input: {
    ...typography.body,
    minHeight: layout.minTouchTarget + 4,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    color: colors.textPrimary,
  },
  actions: {
    gap: spacing.xs,
    marginTop: spacing.xs,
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
  cancelButton: {
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.7,
  },
});
