import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, Text, View } from 'react-native';

import { colors, motion, radii, spacing, typography } from '@/theme/tokens';

const BAR_COUNT = 14;
const BAR_WEIGHTS = [0.35, 0.55, 0.75, 0.9, 1.0, 0.85, 0.65, 0.95, 0.8, 1.0, 0.7, 0.85, 0.6, 0.4];
const MIN_BAR_HEIGHT = 4;
const MAX_BAR_HEIGHT = 24;

interface RecordingIndicatorProps {
  meteringDb?: number;
  elapsedSeconds: number;
}

function normalizeMetering(db: number | undefined): number {
  if (typeof db !== 'number' || Number.isNaN(db)) return 0.1;
  // Typical iOS/Android metering ranges from -60 dBFS (silence) to 0 dBFS (peak)
  const clamped = Math.max(-60, Math.min(0, db));
  return (clamped + 60) / 60;
}

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function RecordingIndicator({ meteringDb, elapsedSeconds }: RecordingIndicatorProps) {
  const level = normalizeMetering(meteringDb);
  const reduceMotionRef = useRef(false);
  const barValues = useRef(
    Array.from({ length: BAR_COUNT }, () => new Animated.Value(MIN_BAR_HEIGHT))
  ).current;

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      reduceMotionRef.current = enabled;
    });
  }, []);

  useEffect(() => {
    const animations = barValues.map((anim, idx) => {
      const targetHeight = reduceMotionRef.current
        ? MIN_BAR_HEIGHT + level * (MAX_BAR_HEIGHT - MIN_BAR_HEIGHT) * 0.6
        : MIN_BAR_HEIGHT + level * (MAX_BAR_HEIGHT - MIN_BAR_HEIGHT) * BAR_WEIGHTS[idx];

      return Animated.timing(anim, {
        toValue: Math.max(MIN_BAR_HEIGHT, Math.min(MAX_BAR_HEIGHT, targetHeight)),
        duration: reduceMotionRef.current ? 0 : motion.fast,
        useNativeDriver: false,
      });
    });

    Animated.parallel(animations).start();
  }, [level, barValues]);

  return (
    <View
      style={styles.pill}
      accessible
      accessibilityLabel={`Recording, ${formatTimer(elapsedSeconds)}`}
    >
      <View style={styles.barsRow}>
        {barValues.map((height, idx) => (
          <Animated.View key={idx} style={[styles.bar, { height }]} />
        ))}
      </View>
      <Text style={styles.timer}>{formatTimer(elapsedSeconds)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accent,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
    minHeight: 56,
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: MAX_BAR_HEIGHT,
  },
  bar: {
    width: 2.5,
    borderRadius: 2,
    backgroundColor: colors.accentText,
  },
  timer: {
    ...typography.bodyMedium,
    color: colors.accentText,
    fontVariant: ['tabular-nums'],
    minWidth: 44,
    textAlign: 'right',
  },
});
