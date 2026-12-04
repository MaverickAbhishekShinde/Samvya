import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const SIMILARITY_THRESHOLD = 0.65;

export interface ContextNewItem {
  id: string;
  type: 'learned' | 'question' | 'to_learn';
  text: string;
  embedding: string | number[] | null;
}

export interface ContextCandidate {
  id: string;
  note_id: string;
  type: 'learned' | 'question' | 'to_learn';
  text: string;
  status: 'open' | 'done' | 'superseded';
  note_title: string;
  note_recorded_at: string;
  similarity: number | null;
}

export interface LearnerContextResult {
  hasEarlierNotes: boolean;
  candidates: ContextCandidate[];
}

export async function getLearnerContext(
  supabase: SupabaseClient,
  userId: string,
  newNoteId: string,
  newNoteRecordedAt: string,
  newItems: ContextNewItem[]
): Promise<LearnerContextResult> {
  const { count: earlierCount, error: countError } = await supabase
    .from('notes')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .neq('id', newNoteId)
    .lt('recorded_at', newNoteRecordedAt);

  if (countError) {
    throw countError;
  }

  if (!earlierCount || earlierCount === 0) {
    return { hasEarlierNotes: false, candidates: [] };
  }

  const candidateMap = new Map<string, ContextCandidate>();

  // 1. Vector similarity search for each new item with an embedding
  for (const item of newItems) {
    if (!item.embedding) continue;

    const { data: matches, error: matchError } = await supabase.rpc('match_items', {
      p_user_id: userId,
      p_query_embedding: item.embedding,
      p_before_timestamp: newNoteRecordedAt,
      p_limit: 5,
    });

    if (matchError) {
      console.error('match_items error:', matchError);
      continue;
    }

    for (const row of matches ?? []) {
      if (typeof row.similarity === 'number' && row.similarity < SIMILARITY_THRESHOLD) {
        continue;
      }
      if (!candidateMap.has(row.id)) {
        candidateMap.set(row.id, {
          id: row.id,
          note_id: row.note_id,
          type: row.type,
          text: row.text,
          status: row.status,
          note_title: row.note_title,
          note_recorded_at: row.note_recorded_at,
          similarity: row.similarity,
        });
      }
    }
  }

  // 2. Also include open questions from earlier notes for resolution checks
  const { data: openQuestions, error: qError } = await supabase
    .from('items')
    .select('id, note_id, type, text, status, notes!inner(title, recorded_at)')
    .eq('user_id', userId)
    .eq('type', 'question')
    .eq('status', 'open')
    .lt('notes.recorded_at', newNoteRecordedAt)
    .order('created_at', { ascending: false })
    .limit(20);

  if (qError) {
    console.error('open questions query error:', qError);
  } else {
    for (const row of openQuestions ?? []) {
      const noteMeta = Array.isArray(row.notes) ? row.notes[0] : row.notes;
      if (!candidateMap.has(row.id) && noteMeta) {
        candidateMap.set(row.id, {
          id: row.id,
          note_id: row.note_id,
          type: row.type,
          text: row.text,
          status: row.status,
          note_title: noteMeta.title,
          note_recorded_at: noteMeta.recorded_at,
          similarity: null,
        });
      }
    }
  }

  return {
    hasEarlierNotes: true,
    candidates: Array.from(candidateMap.values()),
  };
}
