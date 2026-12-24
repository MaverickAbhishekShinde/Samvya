import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Speech from 'expo-speech';
import { Plus, Square, Volume2 } from 'lucide-react-native';

import { logListenTapped } from '@/lib/chat';
import { colors, layout, radii, shadows, spacing, typography } from '@/theme/tokens';
import type { MessageRow } from '@/types/database';

interface ChatMessageListProps {
  messages: MessageRow[];
  userId: string | null;
  thinking: boolean;
  errorText: string | null;
  onRetry?: () => void;
  onSaveToLearn?: (message: MessageRow) => void;
}

export function ChatMessageList({
  messages,
  userId,
  thinking,
  errorText,
  onRetry,
  onSaveToLearn,
}: ChatMessageListProps) {
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      Speech.stop();
    };
  }, []);

  const handleToggleListen = async (msg: MessageRow) => {
    if (speakingId === msg.id) {
      Speech.stop();
      setSpeakingId(null);
      return;
    }

    Speech.stop();
    setSpeakingId(msg.id);
    if (userId) {
      logListenTapped(userId, msg.id).catch(() => {});
    }
    Speech.speak(msg.content, {
      onDone: () => setSpeakingId((curr) => (curr === msg.id ? null : curr)),
      onStopped: () => setSpeakingId((curr) => (curr === msg.id ? null : curr)),
      onError: () => setSpeakingId((curr) => (curr === msg.id ? null : curr)),
    });
  };

  return (
    <View style={styles.container}>
      {messages.map((msg) => {
        if (msg.role === 'user') {
          return (
            <View key={msg.id} style={styles.userRow}>
              <View style={styles.userBubble}>
                <Text style={styles.userText}>{msg.content}</Text>
              </View>
            </View>
          );
        }

        const isSpeaking = speakingId === msg.id;
        return (
          <View key={msg.id} style={styles.assistantRow}>
            <Text style={styles.assistantText}>{msg.content}</Text>

            <View style={styles.assistantFooter}>
              <View style={styles.sourcesWrap}>
                {(msg.sources ?? [])
                  .filter((src) => Boolean(src.note_id))
                  .map((src, idx) => (
                    <Pressable
                      key={`${src.item_id}-${idx}`}
                      onPress={() =>
                        router.push({
                          pathname: '/note/[id]',
                          params: { id: src.note_id, highlightItemId: src.item_id },
                        })
                      }
                      style={({ pressed }) => [
                        styles.sourceChip,
                        pressed && styles.pressed,
                      ]}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel={`From your note, ${src.date}`}
                    >
                      <Text style={styles.sourceChipText}>
                        From your note, {src.date}
                      </Text>
                    </Pressable>
                  ))}
              </View>

              <View style={styles.replyControls}>
                {onSaveToLearn ? (
                  <Pressable
                    onPress={() => onSaveToLearn(msg)}
                    style={styles.listenButton}
                    accessibilityRole="button"
                    accessibilityLabel="Save to learn"
                  >
                    <Plus size={14} color={colors.textSecondary} strokeWidth={1.5} />
                    <Text style={styles.listenText}>To learn</Text>
                  </Pressable>
                ) : null}

                <Pressable
                  onPress={() => handleToggleListen(msg)}
                  style={styles.listenButton}
                  accessibilityRole="button"
                  accessibilityLabel={isSpeaking ? 'Stop listening' : 'Listen to reply'}
                >
                  {isSpeaking ? (
                    <Square size={14} color={colors.textPrimary} strokeWidth={1.75} />
                  ) : (
                    <Volume2 size={15} color={colors.textSecondary} strokeWidth={1.5} />
                  )}
                  <Text style={styles.listenText}>
                    {isSpeaking ? 'Stop' : 'Listen'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        );
      })}

      {thinking ? <Text style={styles.thinkingText}>Thinking…</Text> : null}

      {errorText ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorText}</Text>
          {onRetry ? (
            <Pressable
              onPress={onRetry}
              style={styles.retryButton}
              accessibilityRole="button"
              accessibilityLabel="Retry"
            >
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.md,
  },
  userRow: {
    alignItems: 'flex-end',
  },
  userBubble: {
    maxWidth: '84%',
    backgroundColor: colors.accent,
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 4,
    ...shadows.pill,
  },
  userText: {
    ...typography.body,
    color: colors.accentText,
  },
  assistantRow: {
    backgroundColor: colors.background,
    borderRadius: radii.card,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm + 2,
    ...shadows.card,
  },
  assistantText: {
    ...typography.reading,
  },
  assistantFooter: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  sourcesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    flexShrink: 1,
  },
  sourceChip: {
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    minHeight: 32,
    justifyContent: 'center',
  },
  sourceChipText: {
    ...typography.caption,
    fontSize: 12,
    color: colors.textSecondary,
  },
  listenButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 34,
    paddingHorizontal: spacing.sm + 4,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  replyControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  listenText: {
    ...typography.captionMedium,
    fontSize: 12,
    color: colors.textSecondary,
  },
  thinkingText: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  errorText: {
    ...typography.caption,
    color: colors.error,
  },
  retryButton: {
    minHeight: layout.minTouchTarget - 8,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  retryText: {
    ...typography.captionMedium,
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.75,
  },
});
