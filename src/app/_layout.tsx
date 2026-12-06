import { useEffect } from 'react';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Stack, router, useSegments } from 'expo-router';
import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { colors } from '@/theme/tokens';

SplashScreen.preventAutoHideAsync();

function RootNavigator({ fontsReady }: { fontsReady: boolean }) {
  const { session, isLoading } = useAuth();
  const segments = useSegments();

  useEffect(() => {
    if (fontsReady && !isLoading) {
      SplashScreen.hideAsync();
    }
  }, [fontsReady, isLoading]);

  useEffect(() => {
    if (!fontsReady || isLoading) return;

    const inAuthScreen = segments[0] === 'auth';
    if (!session && !inAuthScreen) {
      router.replace('/auth');
    } else if (session && inAuthScreen) {
      router.replace('/');
    }
  }, [fontsReady, isLoading, session, segments]);

  useEffect(() => {
    if (!fontsReady || isLoading || !session) return;

    const handleNotificationData = (data: Record<string, unknown> | undefined) => {
      const noteId = typeof data?.noteId === 'string' ? data.noteId : null;
      const itemId = typeof data?.itemId === 'string' ? data.itemId : undefined;
      if (noteId) {
        router.push({
          pathname: '/note/[id]',
          params: itemId ? { id: noteId, highlightItemId: itemId } : { id: noteId },
        });
      }
    };

    Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) {
        handleNotificationData(
          response.notification.request.content.data as Record<string, unknown> | undefined
        );
      }
    });

    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      handleNotificationData(
        response.notification.request.content.data as Record<string, unknown> | undefined
      );
    });

    return () => sub.remove();
  }, [fontsReady, isLoading, session]);

  if (!fontsReady || isLoading) {
    return null;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: 'default',
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="auth" options={{ animation: 'fade' }} />
      <Stack.Screen
        name="record"
        options={{
          presentation: 'fullScreenModal',
          animation: 'fade',
          gestureEnabled: false,
        }}
      />
      <Stack.Screen
        name="processing"
        options={{
          animation: 'fade',
          gestureEnabled: false,
        }}
      />
      <Stack.Screen name="note/[id]" />
      <Stack.Screen name="topic/[id]" />
      <Stack.Screen name="ask" />
      <Stack.Screen name="doubt/[id]" />
      <Stack.Screen name="chat/[id]" />
      <Stack.Screen name="conversations/[topicId]" />
      <Stack.Screen name="talk-back-history" />
      <Stack.Screen name="wrap-up/[conversationId]" />
      <Stack.Screen
        name="talk-back"
        options={{
          presentation: 'fullScreenModal',
          animation: 'fade',
          gestureEnabled: false,
        }}
      />
      <Stack.Screen name="settings" />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
  });

  const fontsReady = fontsLoaded || Boolean(fontError);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AuthProvider>
        <RootNavigator fontsReady={fontsReady} />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
