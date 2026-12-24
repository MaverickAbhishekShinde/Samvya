import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

const NOTIFICATION_MAP_KEY = 'samvya_reminder_notifications_v1';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

type NotificationMap = Record<string, string>;

async function getNotificationMap(): Promise<NotificationMap> {
  try {
    const raw = await AsyncStorage.getItem(NOTIFICATION_MAP_KEY);
    return raw ? (JSON.parse(raw) as NotificationMap) : {};
  } catch {
    return {};
  }
}

async function saveNotificationMap(map: NotificationMap): Promise<void> {
  await AsyncStorage.setItem(NOTIFICATION_MAP_KEY, JSON.stringify(map));
}

export async function getNotificationPermissionStatus(): Promise<{
  granted: boolean;
  canAskAgain: boolean;
}> {
  const settings = await Notifications.getPermissionsAsync();
  return {
    granted:
      settings.granted ||
      settings.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL,
    canAskAgain: settings.canAskAgain,
  };
}

export async function requestNotificationPermission(): Promise<boolean> {
  const result = await Notifications.requestPermissionsAsync();
  return (
    result.granted ||
    result.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  );
}

export async function scheduleItemReminder(params: {
  itemId: string;
  noteId: string;
  conversationId?: string | null;
  itemText: string;
  fireAt: Date;
}): Promise<boolean> {
  const { granted } = await getNotificationPermissionStatus();
  if (!granted) return false;

  await cancelItemReminder(params.itemId);

  if (params.fireAt.getTime() <= Date.now()) {
    return false;
  }

  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      title: 'Samvya',
      body: `You wanted to learn: ${params.itemText}.`,
      data: {
        noteId: params.noteId || null,
        conversationId: params.conversationId ?? null,
        itemId: params.itemId,
      },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: params.fireAt,
    },
  });

  const map = await getNotificationMap();
  map[params.itemId] = notificationId;
  await saveNotificationMap(map);
  return true;
}

export async function cancelItemReminder(itemId: string): Promise<void> {
  const map = await getNotificationMap();
  const existingId = map[itemId];
  if (existingId) {
    await Notifications.cancelScheduledNotificationAsync(existingId).catch(() => {});
    delete map[itemId];
    await saveNotificationMap(map);
  }
}

export async function cancelAllReminders(): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});
  await AsyncStorage.removeItem(NOTIFICATION_MAP_KEY);
}

export function getPresetReminderDates(now: Date = new Date()) {
  const tonight = new Date(now);
  tonight.setHours(20, 0, 0, 0);
  if (tonight.getTime() <= now.getTime()) {
    tonight.setDate(tonight.getDate() + 1);
  }

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);

  const weekend = new Date(now);
  const day = weekend.getDay(); // 0 = Sun, 6 = Sat
  const daysUntilSat = day === 6 ? 7 : (6 - day + 7) % 7 || 7;
  weekend.setDate(weekend.getDate() + daysUntilSat);
  weekend.setHours(10, 0, 0, 0);

  return { tonight, tomorrow, weekend };
}

export function formatReminderLabel(isoDate: string): string {
  const date = new Date(isoDate);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow =
    date.getFullYear() === tomorrow.getFullYear() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getDate() === tomorrow.getDate();

  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Today, ${time}`;
  if (isTomorrow) return `Tomorrow, ${time}`;
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}
