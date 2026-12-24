import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  AudioModule,
  AudioQuality,
  IOSOutputFormat,
  setAudioModeAsync,
  useAudioRecorder,
  type RecordingOptions,
} from 'expo-audio';
import { Mic, Send, Square } from 'lucide-react-native';

import { transcribeChatAudio } from '@/lib/chat';
import { colors, layout, radii, shadows, spacing, typography } from '@/theme/tokens';

const CHAT_RECORD_OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 24000,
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

interface ChatInputBarProps {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  placeholder: string;
  disabled?: boolean;
}

export function ChatInputBar({
  value,
  onChangeText,
  onSend,
  placeholder,
  disabled = false,
}: ChatInputBarProps) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorder = useAudioRecorder(CHAT_RECORD_OPTIONS);

  const handleMicPress = async () => {
    if (disabled || transcribing) return;

    if (recording) {
      setRecording(false);
      setTranscribing(true);
      try {
        await recorder.stop();
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});

        const uri = recorder.uri;
        if (uri) {
          const transcript = await transcribeChatAudio(uri);
          if (transcript) {
            onChangeText(value ? `${value.trim()} ${transcript}` : transcript);
          }
        }
      } catch {
        Alert.alert('Could not transcribe audio. Try again.');
      } finally {
        setTranscribing(false);
      }
      return;
    }

    const perm = await AudioModule.getRecordingPermissionsAsync();
    if (!perm.granted) {
      const req = await AudioModule.requestRecordingPermissionsAsync();
      if (!req.granted) {
        Alert.alert(
          'Microphone is off',
          'Allow microphone access in your phone settings to dictate a question.'
        );
        return;
      }
    }

    try {
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await recorder.prepareToRecordAsync(CHAT_RECORD_OPTIONS);
      recorder.record();
      setRecording(true);
    } catch {
      Alert.alert('Could not start recording. Try again.');
    }
  };

  const canSend = Boolean(value.trim()) && !disabled && !recording && !transcribing;

  return (
    <View style={styles.bar}>
      <Pressable
        onPress={handleMicPress}
        disabled={disabled || transcribing}
        style={[styles.micButton, recording && styles.micButtonRecording]}
        accessibilityRole="button"
        accessibilityLabel={recording ? 'Stop recording' : 'Voice input'}
      >
        {transcribing ? (
          <ActivityIndicator size="small" color={colors.accentText} />
        ) : recording ? (
          <Square size={15} color={colors.accentText} strokeWidth={1.75} />
        ) : (
          <Mic size={19} color={colors.accentText} strokeWidth={1.75} />
        )}
      </Pressable>

      <View style={styles.inputPill}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={
            recording
              ? 'Listening… tap mic to finish'
              : transcribing
                ? 'Transcribing…'
                : placeholder
          }
          placeholderTextColor={colors.textTertiary}
          multiline
          maxLength={2000}
          editable={!disabled && !recording && !transcribing}
          style={styles.input}
          accessibilityLabel={placeholder}
        />

        <Pressable
          onPress={onSend}
          disabled={!canSend}
          style={[styles.sendButton, !canSend && styles.sendDisabled]}
          accessibilityRole="button"
          accessibilityLabel="Send message"
        >
          <Send size={15} color={canSend ? colors.textPrimary : colors.textTertiary} strokeWidth={1.75} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    paddingHorizontal: spacing.screenPadding,
    paddingVertical: spacing.sm,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  inputPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: colors.background,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card + 8,
    paddingLeft: spacing.md,
    paddingRight: 4,
    paddingVertical: 2,
    ...shadows.pill,
  },
  input: {
    flex: 1,
    ...typography.body,
    minHeight: layout.minTouchTarget - 4,
    maxHeight: 110,
    paddingVertical: spacing.sm,
    color: colors.textPrimary,
  },
  micButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.pill,
  },
  micButtonRecording: {
    opacity: 0.78,
  },
  sendButton: {
    width: layout.minTouchTarget - 6,
    height: layout.minTouchTarget - 4,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendDisabled: {
    opacity: 0.4,
  },
});
