import { File } from 'expo-file-system';

import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import type { PendingRecording } from '@/lib/pendingRecordings';

export type ProcessStep = 'listening' | 'extracting';

export type ProcessNoteOutcome =
  | { kind: 'success'; noteId: string }
  | { kind: 'ask_intent'; transcript: string }
  | { kind: 'no_speech' }
  | { kind: 'ai_not_configured' }
  | { kind: 'unauthorized' }
  | { kind: 'failed'; message: string };

function getMimeType(uri: string): string {
  const lower = uri.toLowerCase();
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.3gp')) return 'audio/3gpp';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  return 'audio/mp4';
}

export async function processRecordingWithBackend(
  recording: PendingRecording,
  onStep?: (step: ProcessStep) => void,
  forceCapture = false
): Promise<ProcessNoteOutcome> {
  if (!isSupabaseConfigured) {
    return { kind: 'failed', message: 'Supabase is not configured.' };
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    return { kind: 'unauthorized' };
  }

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const endpoint = `${supabaseUrl}/functions/v1/process-note`;

  const mimeType = getMimeType(recording.fileUri);
  let audioBase64: string;
  try {
    const file = new File(recording.fileUri);
    audioBase64 = await file.base64();
  } catch (err) {
    if (__DEV__) console.warn('Failed to read local audio file:', err);
    return { kind: 'failed', message: "Couldn't read the local audio file." };
  }

  onStep?.('listening');

  // Switch to the second status line once upload/request is in flight
  const stepTimer = setTimeout(() => {
    onStep?.('extracting');
  }, 2200);

  const startedAtMs = Date.now();
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({
        audio_base64: audioBase64,
        mime_type: mimeType,
        recorded_at: recording.recordedAt,
        duration_sec: recording.durationSec,
        current_datetime: new Date().toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        force_capture: forceCapture,
      }),
    });

    clearTimeout(stepTimer);
    if (__DEV__) {
      console.log(`[timing] process-note round-trip: ${Date.now() - startedAtMs}ms (status=${response.status})`);
    }

    if (response.status === 401) {
      return { kind: 'unauthorized' };
    }

    const rawText = await response.text();
    let data: Record<string, unknown> | null = null;
    try {
      data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      if (__DEV__) console.warn('process-note failed:', response.status);
      if (data?.error_code === 'AI_NOT_CONFIGURED') {
        return { kind: 'ai_not_configured' };
      }
      return {
        kind: 'failed',
        message:
          (typeof data?.error === 'string' && data.error) ||
          "Couldn't process this. Try again",
      };
    }

    if (data?.has_speech === false) {
      return { kind: 'no_speech' };
    }

    if (data?.intent === 'ask' && typeof data?.transcript === 'string') {
      return { kind: 'ask_intent', transcript: data.transcript };
    }

    if (typeof data?.note_id === 'string') {
      return { kind: 'success', noteId: data.note_id };
    }

    if (__DEV__) console.warn('process-note unexpected response');
    return { kind: 'failed', message: "Couldn't process this. Try again" };
  } catch (err) {
    clearTimeout(stepTimer);
    if (__DEV__) console.warn('process-note network/fetch error:', err);
    return { kind: 'failed', message: "Couldn't process this. Try again" };
  }
}
