import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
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
import * as Network from 'expo-network';
import { router } from 'expo-router';

import { RecordingIndicator } from '@/components/RecordingIndicator';
import { APP_CONFIG } from '@/config/app';
import {
  deleteLocalRecordingFile,
  enqueuePendingRecording,
  saveRecordingToPendingDir,
  setActiveRecordingMarker,
} from '@/lib/pendingRecordings';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { navigateBackOrHome } from '@/utils/navigation';

const FIRST_RECORD_KEY = 'samvya_has_recorded_v1';
const FIRST_TIME_PROMPT = 'What are you learning right now?';

const HELPER_PROMPTS = [
  'What did you learn today?',
  "What's confusing right now?",
  'What do you want to learn next?',
];

const VOICE_RECORDING_OPTIONS: RecordingOptions = {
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
    bitsPerSecond: 32000,
  },
};

type ScreenPhase = 'checking' | 'rationale' | 'denied' | 'recording' | 'too_short' | 'error';

export default function RecordScreen() {
  const [phase, setPhase] = useState<ScreenPhase>('checking');
  const [prompt, setPrompt] = useState(FIRST_TIME_PROMPT);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const finishingRef = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(FIRST_RECORD_KEY)
      .then((seen) => {
        if (seen === '1') {
          setPrompt(
            HELPER_PROMPTS[Math.floor(Math.random() * HELPER_PROMPTS.length)]
          );
        }
      })
      .catch(() => {});
  }, []);

  const audioRecorder = useAudioRecorder(VOICE_RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(audioRecorder, 100);

  const elapsedSeconds = Math.floor((recorderState.durationMillis ?? 0) / 1000);
  const showWarning = elapsedSeconds >= APP_CONFIG.recording.warningAtSeconds;

  const startRecording = useCallback(async () => {
    try {
      setErrorMessage(null);
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await audioRecorder.prepareToRecordAsync(VOICE_RECORDING_OPTIONS);
      audioRecorder.record();
      setPhase('recording');
      AsyncStorage.setItem(FIRST_RECORD_KEY, '1').catch(() => {});
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      setActiveRecordingMarker({
        startedAt: new Date().toISOString(),
        fileUri: audioRecorder.uri ?? undefined,
      }).catch(() => {});
    } catch {
      setErrorMessage('Could not start recording. Try again.');
      setPhase('error');
    }
  }, [audioRecorder]);

  useEffect(() => {
    let active = true;
    AudioModule.getRecordingPermissionsAsync().then((res) => {
      if (!active) return;
      if (res.granted) {
        startRecording();
      } else if (!res.canAskAgain) {
        setPhase('denied');
      } else {
        setPhase('rationale');
      }
    });
    return () => {
      active = false;
    };
  }, [startRecording]);

  const handleRequestPermission = async () => {
    const res = await AudioModule.requestRecordingPermissionsAsync();
    if (res.granted) {
      await startRecording();
    } else {
      setPhase('denied');
    }
  };

  const stopAndCleanMode = useCallback(async () => {
    try {
      if (audioRecorder.isRecording) {
        await audioRecorder.stop();
      }
    } finally {
      await setActiveRecordingMarker(null);
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});
    }
  }, [audioRecorder]);

  const handleDone = useCallback(async () => {
    if (finishingRef.current) return;
    finishingRef.current = true;

    try {
      const durationSec = Math.floor((recorderState.durationMillis ?? 0) / 1000);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      await stopAndCleanMode();

      const recordedUri = audioRecorder.uri ?? recorderState.url ?? null;
      if (durationSec < APP_CONFIG.recording.minDurationSeconds) {
        if (recordedUri) deleteLocalRecordingFile(recordedUri);
        finishingRef.current = false;
        setPhase('too_short');
        return;
      }

      if (!recordedUri) {
        finishingRef.current = false;
        setErrorMessage('Recording file was not saved. Try again.');
        setPhase('error');
        return;
      }

      const pendingId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const persistedUri = await saveRecordingToPendingDir(recordedUri, pendingId);

      let isOnline = true;
      try {
        const net = await Network.getNetworkStateAsync();
        isOnline = Boolean(net.isConnected && net.isInternetReachable !== false);
      } catch {
        isOnline = true;
      }

      await enqueuePendingRecording({
        id: pendingId,
        fileUri: persistedUri,
        recordedAt: new Date().toISOString(),
        durationSec,
        status: isOnline ? 'processing' : 'waiting_connection',
      });

      if (!isOnline) {
        router.replace('/');
      } else {
        router.replace({ pathname: '/processing', params: { pendingId } });
      }
    } catch (err) {
      if (__DEV__) console.warn('handleDone error:', err);
      finishingRef.current = false;
      const detail = err instanceof Error ? err.message : '';
      setErrorMessage(
        detail ? `Could not save recording (${detail}).` : 'Could not save recording. Try again.'
      );
      setPhase('error');
    }
  }, [audioRecorder.uri, recorderState.durationMillis, recorderState.url, stopAndCleanMode]);

  // Auto-stop at 5:00
  useEffect(() => {
    if (
      phase === 'recording' &&
      elapsedSeconds >= APP_CONFIG.recording.maxDurationSeconds &&
      !finishingRef.current
    ) {
      handleDone();
    }
  }, [phase, elapsedSeconds, handleDone]);

  const performCancel = async () => {
    const uri = audioRecorder.uri;
    await stopAndCleanMode();
    if (uri) deleteLocalRecordingFile(uri);
    navigateBackOrHome();
  };

  const handleCancel = () => {
    if (
      phase === 'recording' &&
      elapsedSeconds > APP_CONFIG.recording.cancelConfirmThresholdSeconds
    ) {
      Alert.alert('Discard recording?', 'Your spoken note will not be saved.', [
        { text: 'Keep recording', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: performCancel },
      ]);
      return;
    }
    performCancel();
  };

  if (phase === 'checking') {
    return <SafeAreaView style={styles.container} edges={['top', 'bottom']} />;
  }

  if (phase === 'rationale') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.centerBlock}>
          <Text style={styles.sheetTitle}>Microphone access</Text>
          <Text style={styles.sheetBody}>
            To record your voice, {APP_CONFIG.name} needs your microphone. Your audio is sent
            securely to be turned into text, and we do not keep it. Only the text is saved.
          </Text>
        </View>
        <View style={styles.footer}>
          <Pressable
            onPress={handleRequestPermission}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Allow microphone"
          >
            <Text style={styles.primaryButtonText}>Allow microphone</Text>
          </Pressable>
          <Pressable
            onPress={navigateBackOrHome}
            style={styles.cancelButton}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (phase === 'denied') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.centerBlock}>
          <Text style={styles.sheetTitle}>Microphone is turned off</Text>
          <Text style={styles.sheetBody}>
            Allow microphone access in your phone settings to record voice notes.
          </Text>
        </View>
        <View style={styles.footer}>
          <Pressable
            onPress={() => Linking.openSettings()}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Open settings"
          >
            <Text style={styles.primaryButtonText}>Open settings</Text>
          </Pressable>
          <Pressable
            onPress={navigateBackOrHome}
            style={styles.cancelButton}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (phase === 'too_short' || phase === 'error') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.centerBlock}>
          <Text style={styles.sheetBody}>
            {phase === 'too_short'
              ? 'That was very short. Try again?'
              : errorMessage ?? 'Something went wrong. Try again.'}
          </Text>
        </View>
        <View style={styles.footer}>
          <Pressable
            onPress={startRecording}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Try again"
          >
            <Text style={styles.primaryButtonText}>Try again</Text>
          </Pressable>
          <Pressable
            onPress={navigateBackOrHome}
            style={styles.cancelButton}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.topPrompt}>
        <Text style={styles.helperText} maxFontSizeMultiplier={1.3}>
          {prompt}
        </Text>
        <Text style={styles.askHintText} maxFontSizeMultiplier={1.2}>
          To ask about your notes, use Ask.
        </Text>
      </View>

      <View style={styles.centerBlock}>
        <RecordingIndicator
          meteringDb={recorderState.metering}
          elapsedSeconds={elapsedSeconds}
        />
        {showWarning ? (
          <Text style={styles.warningText}>30 seconds left</Text>
        ) : null}
      </View>

      <View style={styles.footer}>
        <Pressable
          onPress={handleDone}
          style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Done recording"
        >
          <Text style={styles.primaryButtonText}>Done</Text>
        </Pressable>
        <Pressable
          onPress={handleCancel}
          style={styles.cancelButton}
          accessibilityRole="button"
          accessibilityLabel="Cancel recording"
        >
          <Text style={styles.cancelText}>Cancel</Text>
        </Pressable>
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
  topPrompt: {
    paddingTop: spacing.xl,
    alignItems: 'center',
    gap: spacing.xs,
  },
  helperText: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  askHintText: {
    ...typography.caption,
    color: colors.textTertiary,
    textAlign: 'center',
  },
  centerBlock: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
  },
  sheetTitle: {
    ...typography.heading,
    textAlign: 'center',
  },
  sheetBody: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  warningText: {
    ...typography.caption,
    color: colors.textSecondary,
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
  pressed: {
    opacity: 0.85,
  },
  primaryButtonText: {
    ...typography.bodyMedium,
    color: colors.accentText,
  },
  cancelButton: {
    minHeight: layout.minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  cancelText: {
    ...typography.body,
    color: colors.textSecondary,
  },
});
