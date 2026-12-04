export const APP_CONFIG = {
  name: 'Samvya',
  tagline: 'Think out loud. Remember it all.',
  feedbackEmail: 'support@samvya.app',
  recording: {
    minDurationSeconds: 3,
    warningAtSeconds: 270, // 4:30
    maxDurationSeconds: 300, // 5:00
    cancelConfirmThresholdSeconds: 10,
  },
} as const;
