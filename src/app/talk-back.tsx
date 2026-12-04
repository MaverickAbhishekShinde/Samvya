import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AudioModule,
  AudioQuality,
  IOSOutputFormat,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
  type RecordingOptions,
} from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { router, type Href } from 'expo-router';
import * as Speech from 'expo-speech';
import { Clock, Mic, Pause, Square } from 'lucide-react-native';

import { useAuth } from '@/contexts/AuthContext';
import {
  createScopedConversation,
  registerTalkBackConversationId,
  sendChatReply,
  transcribeChatAudio,
} from '@/lib/chat';
import { supabase } from '@/lib/supabase';
import { colors, layout, motion, radii, spacing, typography } from '@/theme/tokens';
import { navigateBackOrHome } from '@/utils/navigation';

type TalkPhase = 'idle' | 'listening' | 'thinking' | 'speaking';

const BAR_COUNT = 16;
const BAR_WEIGHTS = [
  0.35, 0.55, 0.75, 0.9, 1.0, 0.85, 0.65, 0.95, 0.8, 1.0, 0.7, 0.85, 0.6, 0.75, 0.5, 0.35,
];
const MIN_BAR = 5;
const MAX_BAR = 30;

const TALK_RECORD_OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 24000,
  isMeteringEnabled: true,
  android: {
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
  },
  ios: {
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.LOW,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {
    mimeType: 'audio/webm',
    bitsPerSecond: 24000,
  },
};

function normalizeDb(db: number | undefined): number {
  if (typeof db !== 'number' || Number.isNaN(db)) return 0.15;
  const clamped = Math.max(-60, Math.min(0, db));
  return (clamped + 60) / 60;
}

export default function TalkBackScreen() {
  const { user } = useAuth();
  const [phase, setPhase] = useState<TalkPhase>('idle');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [userTurnsCount, setUserTurnsCount] = useState(0);
  const [focusTopicName, setFocusTopicName] = useState<string | null>(null);
  const [lastUserText, setLastUserText] = useState<string | null>(null);
  const [lastAssistantText, setLastAssistantText] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const recorder = useAudioRecorder(TALK_RECORD_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 100);
  const barValues = useRef(
    Array.from({ length: BAR_COUNT }, () => new Animated.Value(MIN_BAR))
  ).current;

  // Log talkback_started & ensure home-scope conversation exists
  useEffect(() => {
    if (!user) return;
    let active = true;

    supabase
      .from('events')
      .insert({ user_id: user.id, name: 'talkback_started', props: {} })
      .then(() => {});

    createScopedConversation({
      userId: user.id,
      scopeType: 'home',
      scopeId: null,
    })
      .then((conv) => {
        if (active) {
          setConversationId(conv.id);
          registerTalkBackConversationId(conv.id);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      Speech.stop();
    };
  }, [user]);

  // Animate bars for listening or speaking
  useEffect(() => {
    if (phase === 'listening') {
      const level = normalizeDb(recorderState.metering);
      Animated.parallel(
        barValues.map((anim, idx) =>
          Animated.timing(anim, {
            toValue: Math.max(
              MIN_BAR,
              MIN_BAR + level * (MAX_BAR - MIN_BAR) * BAR_WEIGHTS[idx]
            ),
            duration: motion.fast,
            useNativeDriver: false,
          })
        )
      ).start();
      return;
    }

    if (phase === 'speaking') {
      const interval = setInterval(() => {
        Animated.parallel(
          barValues.map((anim, idx) =>
            Animated.timing(anim, {
              toValue:
                MIN_BAR +
                (0.25 + Math.random() * 0.65) *
                  (MAX_BAR - MIN_BAR) *
                  BAR_WEIGHTS[idx],
              duration: 180,
              useNativeDriver: false,
            })
          )
        ).start();
      }, 200);
      return () => clearInterval(interval);
    }

    Animated.parallel(
      barValues.map((anim) =>
        Animated.timing(anim, {
          toValue: MIN_BAR,
          duration: motion.fast,
          useNativeDriver: false,
        })
      )
    ).start();
  }, [phase, recorderState.metering, barValues]);

  const handleEnd = async () => {
    Speech.stop();
    if (recorder.isRecording) {
      await recorder.stop().catch(() => {});
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});
    }
    if (userTurnsCount >= 2 && conversationId) {
      router.replace(`/wrap-up/${conversationId}` as Href);
      return;
    }
    navigateBackOrHome();
  };

  const handleOpenHistory = async () => {
    Speech.stop();
    router.push('/talk-back-history' as Href);
  };

  const startListening = useCallback(async () => {
    setErrorText(null);
    const perm = await AudioModule.getRecordingPermissionsAsync();
    if (!perm.granted) {
      const req = await AudioModule.requestRecordingPermissionsAsync();
      if (!req.granted) {
        Alert.alert(
          'Microphone is off',
          'Allow microphone access in your phone settings to talk back.'
        );
        return;
      }
    }

    try {
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await recorder.prepareToRecordAsync(TALK_RECORD_OPTIONS);
      recorder.record();
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      setPhase('listening');
    } catch {
      setErrorText('Could not start microphone. Try again.');
      setPhase('idle');
    }
  }, [recorder]);

  const finishTurnAndReply = useCallback(async () => {
    if (!user) return;
    setPhase('thinking');
    setErrorText(null);

    try {
      await recorder.stop();
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});

      const uri = recorder.uri;
      if (!uri) {
        setPhase('idle');
        return;
      }

      const transcript = await transcribeChatAudio(uri);
      if (!transcript.trim()) {
        setErrorText("I couldn't hear anything. Try again?");
        setPhase('idle');
        return;
      }

      setLastUserText(transcript);

      let convId = conversationId;
      if (!convId) {
        const conv = await createScopedConversation({
          userId: user.id,
          scopeType: 'home',
          scopeId: null,
        });
        convId = conv.id;
        setConversationId(conv.id);
        registerTalkBackConversationId(conv.id);
      }

      const replyRes = await sendChatReply({
        conversationId: convId,
        message: transcript,
        mode: 'voice',
      });

      setUserTurnsCount((c) => c + 1);
      if (replyRes.focusTopic) {
        setFocusTopicName(replyRes.focusTopic.name);
      }

      const replyText = replyRes.message.content;
      setLastAssistantText(replyText);
      setPhase('speaking');

      Speech.speak(replyText, {
        onDone: () => setPhase((curr) => (curr === 'speaking' ? 'idle' : curr)),
        onStopped: () => setPhase((curr) => (curr === 'speaking' ? 'idle' : curr)),
        onError: () => setPhase((curr) => (curr === 'speaking' ? 'idle' : curr)),
      });
    } catch (err) {
      setErrorText(
        err instanceof Error ? err.message : "Couldn't answer. Try again"
      );
      setPhase('idle');
    }
  }, [user, recorder, conversationId]);

  const handleMainButton = async () => {
    if (phase === 'idle') {
      await startListening();
    } else if (phase === 'listening') {
      await finishTurnAndReply();
    } else if (phase === 'speaking') {
      Speech.stop();
      setPhase('idle');
    }
  };

  const statusLabel =
    phase === 'listening'
      ? 'Listening'
      : phase === 'thinking'
        ? 'Thinking'
        : phase === 'speaking'
          ? 'Speaking'
          : 'Tap to speak';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          onPress={handleEnd}
          style={styles.endButton}
          accessibilityRole="button"
          accessibilityLabel="End talk back"
        >
          <Text style={styles.endText}>End</Text>
        </Pressable>

        <Pressable
          onPress={handleOpenHistory}
          disabled={!conversationId}
          style={styles.clockButton}
          accessibilityRole="button"
          accessibilityLabel="View talk back conversation"
        >
          <Clock size={20} color={colors.textPrimary} strokeWidth={1.5} />
        </Pressable>
      </View>

      <View style={styles.center}>
        <View style={styles.pill}>
          <View style={styles.barsRow}>
            {barValues.map((height, idx) => (
              <Animated.View key={idx} style={[styles.bar, { height }]} />
            ))}
          </View>
        </View>

        <Text style={styles.statusText}>{statusLabel}</Text>

        {focusTopicName ? (
          <Text style={styles.topicHandoffCaption}>
            Now talking about {focusTopicName}
          </Text>
        ) : null}

        {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}

        {lastAssistantText || lastUserText ? (
          <ScrollView
            style={styles.transcriptScroll}
            showsVerticalScrollIndicator={false}
          >
            {lastUserText ? (
              <Text style={styles.userTranscript}>“{lastUserText}”</Text>
            ) : null}
            {lastAssistantText ? (
              <Text style={styles.assistantTranscript}>{lastAssistantText}</Text>
            ) : null}
          </ScrollView>
        ) : null}
      </View>

      <View style={styles.footer}>
        <Pressable
          onPress={handleMainButton}
          disabled={phase === 'thinking'}
          style={({ pressed }) => [
            styles.actionCircle,
            (pressed || phase === 'thinking') && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={statusLabel}
        >
          {phase === 'listening' ? (
            <Square size={22} color={colors.accentText} strokeWidth={1.75} />
          ) : phase === 'speaking' ? (
            <Pause size={24} color={colors.accentText} strokeWidth={1.75} />
          ) : (
            <Mic size={26} color={colors.accentText} strokeWidth={1.75} />
          )}
        </Pressable>

        <Text style={styles.caption}>Using your notes, doubts and to-dos</Text>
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
    paddingTop: spacing.sm,
  },
  endButton: {
    minHeight: layout.minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  endText: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  clockButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  pill: {
    backgroundColor: colors.accent,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md + 4,
    minHeight: 68,
    alignItems: 'center',
    justifyContent: 'center',
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: MAX_BAR,
  },
  bar: {
    width: 3,
    borderRadius: 2,
    backgroundColor: colors.accentText,
  },
  statusText: {
    ...typography.captionMedium,
    color: colors.textSecondary,
  },
  topicHandoffCaption: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  errorText: {
    ...typography.caption,
    color: colors.error,
    textAlign: 'center',
  },
  transcriptScroll: {
    maxHeight: 220,
    width: '100%',
    marginTop: spacing.sm,
  },
  userTranscript: {
    ...typography.caption,
    color: colors.textTertiary,
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  assistantTranscript: {
    ...typography.reading,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  footer: {
    alignItems: 'center',
    paddingBottom: spacing.xl,
    gap: spacing.md,
  },
  actionCircle: {
    width: layout.micButtonSize,
    height: layout.micButtonSize,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  caption: {
    ...typography.caption,
    color: colors.textTertiary,
  },
});
