import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { APP_CONFIG } from '@/config/app';
import { useAuth } from '@/contexts/AuthContext';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';

type AuthMode = 'login' | 'signup';

export default function AuthScreen() {
  const { signIn, signUp, isConfigured } = useAuth();
  const [mode, setMode] = useState<AuthMode>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const toggleMode = () => {
    setMode((prev) => (prev === 'signup' ? 'login' : 'signup'));
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async () => {
    setError(null);
    setNotice(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const result =
        mode === 'signup'
          ? await signUp(trimmedEmail, password)
          : await signIn(trimmedEmail, password);

      if (result.error) {
        setError(result.error);
      } else if (result.needsEmailConfirmation) {
        setNotice('Check your email to confirm your account, then log in.');
        setMode('login');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.brandBlock}>
            <Text style={styles.title} maxFontSizeMultiplier={1.4}>
              {APP_CONFIG.name}
            </Text>
            <Text style={styles.tagline} maxFontSizeMultiplier={1.3}>
              {APP_CONFIG.tagline}
            </Text>
          </View>

          {!isConfigured ? (
            <View style={styles.configNotice}>
              <Text style={styles.configNoticeText}>
                Supabase is not configured yet. Follow README.md to add your project URL and key
                to .env, then restart Expo.
              </Text>
            </View>
          ) : null}

          <View style={styles.form}>
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Email</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
                returnKeyType="next"
                editable={!submitting}
                style={styles.input}
                accessibilityLabel="Email address"
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Password</Text>
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="At least 6 characters"
                placeholderTextColor={colors.textTertiary}
                secureTextEntry
                autoCapitalize="none"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                textContentType={mode === 'signup' ? 'newPassword' : 'password'}
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
                editable={!submitting}
                style={styles.input}
                accessibilityLabel="Password"
              />
            </View>

            {error ? (
              <Text style={styles.errorText} accessibilityRole="alert">
                {error}
              </Text>
            ) : null}

            {notice ? <Text style={styles.noticeText}>{notice}</Text> : null}

            <Pressable
              onPress={handleSubmit}
              disabled={submitting}
              style={({ pressed }) => [
                styles.primaryButton,
                (pressed || submitting) && styles.primaryButtonPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={mode === 'signup' ? 'Sign up' : 'Log in'}
            >
              {submitting ? (
                <ActivityIndicator color={colors.accentText} size="small" />
              ) : (
                <Text style={styles.primaryButtonText} maxFontSizeMultiplier={1.3}>
                  {mode === 'signup' ? 'Sign up' : 'Log in'}
                </Text>
              )}
            </Pressable>

            <Pressable
              onPress={toggleMode}
              disabled={submitting}
              style={styles.toggleButton}
              accessibilityRole="button"
              accessibilityLabel={
                mode === 'signup' ? 'Switch to log in' : 'Switch to sign up'
              }
            >
              <Text style={styles.toggleText} maxFontSizeMultiplier={1.3}>
                {mode === 'signup'
                  ? 'Already have an account? Log in'
                  : 'New here? Sign up'}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.screenPadding,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingVertical: spacing.xl,
  },
  brandBlock: {
    marginBottom: spacing.xxl,
  },
  title: {
    ...typography.title,
    marginBottom: spacing.xs,
  },
  tagline: {
    ...typography.body,
    color: colors.textSecondary,
  },
  configNotice: {
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  configNoticeText: {
    ...typography.caption,
    color: colors.textPrimary,
  },
  form: {
    gap: spacing.md,
  },
  fieldGroup: {
    gap: spacing.xs,
  },
  label: {
    ...typography.captionMedium,
    color: colors.textSecondary,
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
  errorText: {
    ...typography.caption,
    color: colors.error,
  },
  noticeText: {
    ...typography.caption,
    color: colors.textPrimary,
  },
  primaryButton: {
    marginTop: spacing.sm,
    minHeight: layout.minTouchTarget + 6,
    borderRadius: radii.button,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonPressed: {
    opacity: 0.85,
  },
  primaryButtonText: {
    ...typography.bodyMedium,
    color: colors.accentText,
  },
  toggleButton: {
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
