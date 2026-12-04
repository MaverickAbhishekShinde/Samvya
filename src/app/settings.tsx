import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { ArrowLeft, ChevronRight } from 'lucide-react-native';

import { APP_CONFIG } from '@/config/app';
import { useAuth } from '@/contexts/AuthContext';
import { clearCheckedConnectionsCache } from '@/lib/connections';
import { deleteAllUserData } from '@/lib/notes';
import { cancelAllReminders } from '@/lib/reminders';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { navigateBackOrHome } from '@/utils/navigation';

export default function SettingsScreen() {
  const { user, signOut } = useAuth();
  const [deleting, setDeleting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSignOut = async () => {
    setError(null);
    setSigningOut(true);
    try {
      await signOut();
    } catch {
      setError('Could not log out. Try again.');
      setSigningOut(false);
    }
  };

  const handleSendFeedback = async () => {
    setError(null);
    const mailto = `mailto:${APP_CONFIG.feedbackEmail}?subject=${encodeURIComponent(
      `${APP_CONFIG.name} feedback`
    )}`;
    try {
      const supported = await Linking.canOpenURL(mailto);
      if (supported) {
        await Linking.openURL(mailto);
      } else {
        setError(`No email app found. You can write to ${APP_CONFIG.feedbackEmail}.`);
      }
    } catch {
      setError(`Could not open email. You can write to ${APP_CONFIG.feedbackEmail}.`);
    }
  };

  const performDeleteAllData = async () => {
    if (!user) return;
    setError(null);
    setNotice(null);
    setDeleting(true);
    try {
      await cancelAllReminders();
      await clearCheckedConnectionsCache();
      await deleteAllUserData(user.id);
      setNotice('All your notes and data have been deleted.');
    } catch {
      setError('Could not delete your data. Check your connection and try again.');
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteAllPress = () => {
    Alert.alert(
      'Delete all my notes and data',
      'This will permanently remove all of your notes, saved items, and connections.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Are you sure?',
              'This cannot be undone.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete everything',
                  style: 'destructive',
                  onPress: performDeleteAllData,
                },
              ]
            );
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          onPress={navigateBackOrHome}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel="Back to notes"
        >
          <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={1.5} />
        </Pressable>
        <Text style={styles.headerTitle} maxFontSizeMultiplier={1.3}>
          Settings
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Account</Text>
          <View style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>Email</Text>
              <Text style={styles.rowValue} numberOfLines={1}>
                {user?.email ?? 'Not signed in'}
              </Text>
            </View>
            <View style={styles.divider} />
            <Pressable
              onPress={handleSignOut}
              disabled={signingOut || deleting}
              style={({ pressed }) => [styles.rowButton, pressed && styles.rowPressed]}
              accessibilityRole="button"
              accessibilityLabel="Log out"
            >
              <Text style={styles.rowButtonText}>Log out</Text>
              {signingOut ? (
                <ActivityIndicator size="small" color={colors.textSecondary} />
              ) : null}
            </Pressable>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>How your data is used</Text>
          <View style={styles.card}>
            <Text style={styles.infoText}>
              Audio is sent to Google's Gemini API to be converted to text and is not stored
              by us. Text notes are stored in your account.
            </Text>
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.card}>
            <Pressable
              onPress={handleSendFeedback}
              style={({ pressed }) => [styles.rowButton, pressed && styles.rowPressed]}
              accessibilityRole="button"
              accessibilityLabel="Send feedback"
            >
              <Text style={styles.rowButtonText}>Send feedback</Text>
              <ChevronRight size={18} color={colors.textTertiary} strokeWidth={1.5} />
            </Pressable>
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.card}>
            <Pressable
              onPress={handleDeleteAllPress}
              disabled={deleting || signingOut}
              style={({ pressed }) => [styles.rowButton, pressed && styles.rowPressed]}
              accessibilityRole="button"
              accessibilityLabel="Delete all my notes and data"
            >
              <Text style={styles.deleteText}>Delete all my notes and data</Text>
              {deleting ? (
                <ActivityIndicator size="small" color={colors.textSecondary} />
              ) : null}
            </Pressable>
          </View>
        </View>

        {error ? (
          <Text style={styles.errorText} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}

        {notice ? <Text style={styles.noticeText}>{notice}</Text> : null}
      </ScrollView>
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
    gap: spacing.sm,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  backButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    justifyContent: 'center',
  },
  headerTitle: {
    ...typography.heading,
  },
  scrollContent: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  section: {
    gap: spacing.sm,
  },
  sectionLabel: {
    ...typography.captionMedium,
    color: colors.textSecondary,
    paddingHorizontal: spacing.xs,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    overflow: 'hidden',
  },
  row: {
    minHeight: layout.minTouchTarget + 4,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  rowLabel: {
    ...typography.body,
    color: colors.textSecondary,
  },
  rowValue: {
    ...typography.body,
    color: colors.textPrimary,
    flexShrink: 1,
    textAlign: 'right',
  },
  divider: {
    height: layout.borderWidth,
    backgroundColor: colors.border,
    marginHorizontal: spacing.md,
  },
  rowButton: {
    minHeight: layout.minTouchTarget + 4,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowPressed: {
    opacity: 0.7,
  },
  rowButtonText: {
    ...typography.body,
    color: colors.textPrimary,
  },
  deleteText: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  infoText: {
    ...typography.body,
    color: colors.textSecondary,
    padding: spacing.md,
  },
  errorText: {
    ...typography.caption,
    color: colors.error,
    paddingHorizontal: spacing.xs,
  },
  noticeText: {
    ...typography.caption,
    color: colors.textSecondary,
    paddingHorizontal: spacing.xs,
  },
});
