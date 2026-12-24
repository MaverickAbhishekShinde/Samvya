import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';

const PENDING_QUEUE_KEY = 'samvya_pending_recordings_v1';
const ACTIVE_RECORDING_KEY = 'samvya_active_recording_v1';

export type PendingStatus = 'waiting_connection' | 'processing' | 'failed' | 'ask_intent';

export interface PendingRecording {
  id: string;
  fileUri: string;
  recordedAt: string;
  durationSec: number;
  status: PendingStatus;
  errorMessage?: string;
  askTranscript?: string;
}

export interface ActiveRecordingMarker {
  startedAt: string;
  fileUri?: string;
}

function getPendingDir(): Directory {
  const dir = new Directory(Paths.document, 'pending_recordings');
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function normalizeFileUri(uri: string): string {
  if (uri.startsWith('/')) {
    return `file://${uri}`;
  }
  return uri;
}

export async function saveRecordingToPendingDir(
  sourceUri: string,
  id: string
): Promise<string> {
  const normalizedSource = normalizeFileUri(sourceUri);
  try {
    const dir = getPendingDir();
    const extMatch = /\.[a-z0-9]+$/i.exec(normalizedSource);
    const ext = extMatch ? extMatch[0] : '.m4a';
    const destFile = new File(dir, `${id}${ext}`);
    const sourceFile = new File(normalizedSource);
    if (sourceFile.exists) {
      await sourceFile.copy(destFile);
      try {
        sourceFile.delete();
      } catch {
        // Ignore cleanup failure on temp file
      }
      return destFile.uri;
    }
  } catch (err) {
    if (__DEV__) console.warn('Could not copy recording to pending dir, using original URI:', err);
  }
  return normalizedSource;
}

export function deleteLocalRecordingFile(fileUri: string): void {
  try {
    const file = new File(fileUri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function localFileExistsWithData(fileUri: string): boolean {
  try {
    const file = new File(fileUri);
    return file.exists && (file.size ?? 0) > 0;
  } catch {
    return false;
  }
}

export async function getPendingRecordings(): Promise<PendingRecording[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PendingRecording[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function savePendingRecordings(items: PendingRecording[]): Promise<void> {
  await AsyncStorage.setItem(PENDING_QUEUE_KEY, JSON.stringify(items));
}

export async function enqueuePendingRecording(item: PendingRecording): Promise<void> {
  const current = await getPendingRecordings();
  const filtered = current.filter((x) => x.id !== item.id);
  await savePendingRecordings([item, ...filtered]);
}

export async function updatePendingRecording(
  id: string,
  patch: Partial<PendingRecording>
): Promise<void> {
  const current = await getPendingRecordings();
  const next = current.map((item) => (item.id === id ? { ...item, ...patch } : item));
  await savePendingRecordings(next);
}

export async function removePendingRecording(id: string): Promise<void> {
  const current = await getPendingRecordings();
  const target = current.find((x) => x.id === id);
  if (target) {
    deleteLocalRecordingFile(target.fileUri);
  }
  await savePendingRecordings(current.filter((x) => x.id !== id));
}

export async function setActiveRecordingMarker(
  marker: ActiveRecordingMarker | null
): Promise<void> {
  if (!marker) {
    await AsyncStorage.removeItem(ACTIVE_RECORDING_KEY);
    return;
  }
  await AsyncStorage.setItem(ACTIVE_RECORDING_KEY, JSON.stringify(marker));
}

export async function getActiveRecordingMarker(): Promise<ActiveRecordingMarker | null> {
  try {
    const raw = await AsyncStorage.getItem(ACTIVE_RECORDING_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ActiveRecordingMarker;
  } catch {
    return null;
  }
}
