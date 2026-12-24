import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';

import {
  getPendingRecordings,
  removePendingRecording,
  updatePendingRecording,
} from '@/lib/pendingRecordings';
import { processRecordingWithBackend, type ProcessStep } from '@/lib/processNote';
import { colors, layout, motion, radii, spacing, typography } from '@/theme/tokens';

type ViewState =
  | { kind: 'working'; step: ProcessStep }
  | { kind: 'ask_intent'; transcript: string }
  | { kind: 'no_speech' }
  | { kind: 'ai_not_configured' }
  | { kind: 'failed'; message: string };

export default function ProcessingScreen() {
  const { pendingId, forceCapture } = useLocalSearchParams<{
    pendingId?: string;
    forceCapture?: string;
  }>();
  const [state, setState] = useState<ViewState>({ kind: 'working', step: 'listening' });
  const progressAnim = useRef(new Animated.Value(0.25)).current;

  const animateProgress = useCallback(
    (toValue: number) => {
      Animated.timing(progressAnim, {
        toValue,
        duration: motion.slow,
        useNativeDriver: false,
      }).start();
    },
    [progressAnim]
  );

  const runProcessing = useCallback(
    async (force = false) => {
      if (!pendingId) {
        setState({ kind: 'failed', message: "Couldn't process this. Try again" });
        return;
      }

      const allPending = await getPendingRecordings();
      const target = allPending.find((item) => item.id === pendingId);
      if (!target) {
        setState({ kind: 'failed', message: "Couldn't find this recording." });
        return;
      }

      if (!force && target.status === 'ask_intent' && target.askTranscript) {
        setState({ kind: 'ask_intent', transcript: target.askTranscript });
        return;
      }

      await updatePendingRecording(pendingId, {
        status: 'processing',
        errorMessage: undefined,
      });
      setState({ kind: 'working', step: 'listening' });
      animateProgress(0.35);

      const outcome = await processRecordingWithBackend(
        target,
        (step) => {
          setState({ kind: 'working', step });
          animateProgress(step === 'listening' ? 0.4 : 0.78);
        },
        force
      );

      if (outcome.kind === 'success') {
        animateProgress(1);
        await removePendingRecording(pendingId);
        router.replace({
          pathname: '/note/[id]',
          params: { id: outcome.noteId, isNew: '1' },
        });
        return;
      }

      if (outcome.kind === 'ask_intent') {
        await updatePendingRecording(pendingId, {
          status: 'ask_intent',
          askTranscript: outcome.transcript,
        });
        setState({ kind: 'ask_intent', transcript: outcome.transcript });
        return;
      }

      if (outcome.kind === 'no_speech') {
        await removePendingRecording(pendingId);
        setState({ kind: 'no_speech' });
        return;
      }

      if (outcome.kind === 'ai_not_configured') {
        await updatePendingRecording(pendingId, {
          status: 'failed',
          errorMessage: "AI isn't set up yet",
        });
        setState({ kind: 'ai_not_configured' });
        return;
      }

      if (outcome.kind === 'unauthorized') {
        await updatePendingRecording(pendingId, { status: 'waiting_connection' });
        router.replace('/auth');
        return;
      }

      await updatePendingRecording(pendingId, {
        status: 'failed',
        errorMessage: outcome.message,
      });
      setState({ kind: 'failed', message: outcome.message });
    },
    [pendingId, animateProgress]
  );

  useEffect(() => {
    runProcessing(forceCapture === '1');
  }, [runProcessing, forceCapture]);

  const handleAskIt = async (transcript: string) => {
    if (pendingId) {
      await removePendingRecording(pendingId);
    }
    router.replace({
      pathname: '/ask' as never,
      params: { initialMessage: transcript },
    });
  };

  const progressWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  if (state.kind === 'working') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.center}>
          <Text style={styles.status} maxFontSizeMultiplier={1.3}>
            {state.step === 'listening' ? 'Listening back…' : 'Finding what matters…'}
          </Text>
          <View style={styles.progressTrack} accessibilityRole="progressbar">
            <Animated.View style={[styles.progressFill, { width: progressWidth }]} />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  if (state.kind === 'ask_intent') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.center}>
          <Text style={styles.messageText} maxFontSizeMultiplier={1.3}>
            That sounds like a question for Ask.
          </Text>
          <View style={styles.transcriptCard}>
            <Text style={styles.transcriptText}>“{state.transcript}”</Text>
          </View>
          <View style={styles.actions}>
            <Pressable
              onPress={() => handleAskIt(state.transcript)}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Ask it"
            >
              <Text style={styles.primaryButtonText}>Ask it</Text>
            </Pressable>
            <Pressable
              onPress={() => runProcessing(true)}
              style={styles.secondaryButton}
              accessibilityRole="button"
              accessibilityLabel="Save as note instead"
            >
              <Text style={styles.secondaryButtonText}>Save as note instead</Text>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.center}>
        <Text style={styles.messageText} maxFontSizeMultiplier={1.3}>
          {state.kind === 'no_speech'
            ? "I couldn't hear anything. Try again?"
            : state.kind === 'ai_not_configured'
              ? "AI isn't set up yet"
              : state.message}
        </Text>

        <View style={styles.actions}>
          {state.kind === 'no_speech' ? (
            <Pressable
              onPress={() => router.replace('/record')}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Try again"
            >
              <Text style={styles.primaryButtonText}>Try again</Text>
            </Pressable>
          ) : state.kind === 'failed' ? (
            <Pressable
              onPress={() => runProcessing(false)}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Retry"
            >
              <Text style={styles.primaryButtonText}>Retry</Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => router.replace('/')}
            style={styles.secondaryButton}
            accessibilityRole="button"
            accessibilityLabel="Back to Notes"
          >
            <Text style={styles.secondaryButtonText}>Back to Notes</Text>
          </Pressable>
        </View>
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
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
  },
  status: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  progressTrack: {
    width: 180,
    height: 2,
    backgroundColor: colors.border,
    borderRadius: radii.pill,
    overflow: 'hidden',
  },
  progressFill: {
    height: 2,
    backgroundColor: colors.accent,
  },
  messageText: {
    ...typography.heading,
    textAlign: 'center',
  },
  transcriptCard: {
    width: '100%',
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
  },
  transcriptText: {
    ...typography.reading,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  actions: {
    width: '100%',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  primaryButton: {
    width: '100%',
    minHeight: layout.minTouchTarget + 6,
    borderRadius: radii.button,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.85,
  },
  primaryButtonText: {
    ...typography.bodyMedium,
    color: colors.accentText,
  },
  secondaryButton: {
    minHeight: layout.minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  secondaryButtonText: {
    ...typography.body,
    color: colors.textSecondary,
  },
});
