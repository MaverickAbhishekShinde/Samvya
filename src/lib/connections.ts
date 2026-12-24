import AsyncStorage from '@react-native-async-storage/async-storage';

import { cancelItemReminder } from '@/lib/reminders';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import type { ConnectionKind } from '@/types/database';

const CHECKED_NOTES_KEY = 'samvya_checked_connection_notes_v1';

export async function isNoteConnectionChecked(noteId: string): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(CHECKED_NOTES_KEY);
    if (!raw) return false;
    const list = JSON.parse(raw) as string[];
    return Array.isArray(list) && list.includes(noteId);
  } catch {
    return false;
  }
}

export async function markNoteConnectionChecked(noteId: string): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(CHECKED_NOTES_KEY);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    if (!list.includes(noteId)) {
      await AsyncStorage.setItem(
        CHECKED_NOTES_KEY,
        JSON.stringify([noteId, ...list].slice(0, 200))
      );
    }
  } catch {
    // Ignore cache write errors
  }
}

export async function clearCheckedConnectionsCache(): Promise<void> {
  await AsyncStorage.removeItem(CHECKED_NOTES_KEY).catch(() => {});
}

export interface EnrichedConnection {
  id: string;
  note_id: string;
  new_item_id: string;
  old_item_id: string;
  kind: ConnectionKind;
  explanation: string;
  confidence: number;
  user_response: string | null;
  new_item_text: string;
  old_item_text: string;
  old_note_id: string;
  old_note_recorded_at: string;
}

export async function hasEarlierNotes(
  userId: string,
  noteId: string,
  recordedAt: string
): Promise<boolean> {
  const { count, error } = await supabase
    .from('notes')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .neq('id', noteId)
    .lt('recorded_at', recordedAt);

  if (error) return false;
  return Boolean(count && count > 0);
}

export async function fetchNoteConnections(
  noteId: string
): Promise<EnrichedConnection[]> {
  const { data, error } = await supabase
    .from('connections')
    .select(
      'id, note_id, new_item_id, old_item_id, kind, explanation, confidence, user_response, new_item:items!new_item_id(text), old_item:items!old_item_id(note_id, text, notes!inner(recorded_at))'
    )
    .eq('note_id', noteId)
    .is('user_response', null)
    .order('created_at', { ascending: true });

  if (error) throw error;

  return ((data ?? []) as unknown as Array<{
    id: string;
    note_id: string;
    new_item_id: string;
    old_item_id: string;
    kind: ConnectionKind;
    explanation: string;
    confidence: number;
    user_response: string | null;
    new_item: { text: string } | { text: string }[] | null;
    old_item:
      | {
          note_id: string;
          text: string;
          notes: { recorded_at: string } | { recorded_at: string }[];
        }
      | Array<{
          note_id: string;
          text: string;
          notes: { recorded_at: string } | { recorded_at: string }[];
        }>
      | null;
  }>)
    .map((row) => {
      const newItem = Array.isArray(row.new_item) ? row.new_item[0] : row.new_item;
      const oldItem = Array.isArray(row.old_item) ? row.old_item[0] : row.old_item;
      const oldNote = oldItem
        ? Array.isArray(oldItem.notes)
          ? oldItem.notes[0]
          : oldItem.notes
        : null;

      if (!newItem || !oldItem || !oldNote) return null;

      return {
        id: row.id,
        note_id: row.note_id,
        new_item_id: row.new_item_id,
        old_item_id: row.old_item_id,
        kind: row.kind,
        explanation: row.explanation,
        confidence: row.confidence,
        user_response: row.user_response,
        new_item_text: newItem.text,
        old_item_text: oldItem.text,
        old_note_id: oldItem.note_id,
        old_note_recorded_at: oldNote.recorded_at,
      };
    })
    .filter((x): x is EnrichedConnection => x !== null);
}

export async function runFindConnections(noteId: string): Promise<void> {
  if (!isSupabaseConfigured) return;

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) return;

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const startedAtMs = Date.now();

  const res = await fetch(`${supabaseUrl}/functions/v1/find-connections`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({ note_id: noteId }),
  });
  if (__DEV__) {
    console.log(`[timing] find-connections round-trip: ${Date.now() - startedAtMs}ms (status=${res.status})`);
  }
}

export async function respondToConnection(params: {
  connection: EnrichedConnection;
  userId: string;
  response: string;
}): Promise<void> {
  const { connection, userId, response } = params;

  const { error: connError } = await supabase
    .from('connections')
    .update({ user_response: response })
    .eq('id', connection.id);

  if (connError) throw connError;

  if (response === "I've changed my mind") {
    await supabase
      .from('items')
      .update({ status: 'superseded' })
      .eq('id', connection.old_item_id);
  } else if (response === 'Mark as answered') {
    await cancelItemReminder(connection.old_item_id);
    await supabase
      .from('items')
      .update({ status: 'done' })
      .eq('id', connection.old_item_id);
  } else if (response === 'Save to learn later') {
    await supabase
      .from('items')
      .update({ type: 'todo', status: 'open' })
      .eq('id', connection.new_item_id);
  }

  await supabase.from('events').insert({
    user_id: userId,
    name: 'connection_responded',
    props: {
      connection_id: connection.id,
      kind: connection.kind,
      response,
    },
  });
}
