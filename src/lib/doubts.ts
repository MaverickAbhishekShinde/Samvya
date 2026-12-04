import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import type { DoubtListItem } from '@/lib/notes';
import type { ItemRow, StudySuggestion } from '@/types/database';

export interface RelatedNoteQuote {
  item_id: string;
  note_id: string;
  quote: string;
  date: string;
}

export async function fetchDoubtById(
  itemId: string,
  userId: string
): Promise<DoubtListItem | null> {
  const { data, error } = await supabase
    .from('items')
    .select(
      'id, note_id, user_id, type, text, source_quote, status, reminder_at, edited_by_user, topic_id, study_suggestions, created_at, notes!inner(title, recorded_at), topics(name)'
    )
    .eq('id', itemId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const row = data as unknown as ItemRow & {
    notes: { title: string; recorded_at: string } | { title: string; recorded_at: string }[];
    topics: { name: string } | { name: string }[] | null;
  };
  const noteMeta = Array.isArray(row.notes) ? row.notes[0] : row.notes;
  const topicMeta = Array.isArray(row.topics) ? row.topics[0] : row.topics;

  return {
    id: row.id,
    note_id: row.note_id,
    user_id: row.user_id,
    type: row.type,
    text: row.text,
    source_quote: row.source_quote,
    status: row.status,
    reminder_at: row.reminder_at,
    edited_by_user: row.edited_by_user,
    topic_id: row.topic_id,
    study_suggestions: row.study_suggestions ?? null,
    created_at: row.created_at,
    note_title: noteMeta?.title ?? '',
    note_recorded_at: noteMeta?.recorded_at ?? row.created_at,
    topic_name: topicMeta?.name ?? null,
  };
}

export async function fetchDoubtInsights(itemId: string): Promise<{
  relatedQuotes: RelatedNoteQuote[];
  studySuggestions: StudySuggestion[];
}> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase is not configured.');
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Session expired.');
  }

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const startedAtMs = Date.now();

  const res = await fetch(`${supabaseUrl}/functions/v1/doubt-detail`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({ item_id: itemId }),
  });

  console.log(`[timing] doubt-detail round-trip: ${Date.now() - startedAtMs}ms (status=${res.status})`);

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Could not load study suggestions.');
  }

  return {
    relatedQuotes: (data?.related_quotes as RelatedNoteQuote[]) ?? [],
    studySuggestions: (data?.study_suggestions as StudySuggestion[]) ?? [],
  };
}
