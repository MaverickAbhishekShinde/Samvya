import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const SIMILARITY_THRESHOLD = 0.65;

export interface ContextNewItem {
  id: string;
  type: 'note' | 'doubt' | 'todo';
  text: string;
  embedding: string | number[] | null;
}

export interface ContextCandidate {
  id: string;
  note_id: string;
  type: 'note' | 'doubt' | 'todo';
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

  // 2. Also include open doubts from earlier notes for resolution checks
  const { data: openQuestions, error: qError } = await supabase
    .from('items')
    .select('id, note_id, type, text, status, notes!inner(title, recorded_at)')
    .eq('user_id', userId)
    .eq('type', 'doubt')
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

export interface ScopedContextItem {
  id: string;
  note_id: string;
  type: 'note' | 'doubt' | 'todo';
  text: string;
  note_title: string;
  note_recorded_at: string;
}

export interface ScopedContextNote {
  note_id: string;
  title: string;
  recorded_at: string;
}

export interface ScopedChatContextResult {
  scopeLabel: string;
  scopeSummary: string | null;
  items: ScopedContextItem[];
  usedNotes: ScopedContextNote[];
}

async function embedQueryText(
  apiKey: string,
  embedModel: string,
  embedDim: number,
  text: string
): Promise<number[] | null> {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${embedModel}:embedContent?key=${apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: `models/${embedModel}`,
        content: { parts: [{ text }] },
        outputDimensionality: embedDim,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const values = data?.embedding?.values;
    return Array.isArray(values) ? values : null;
  } catch {
    return null;
  }
}

export async function getScopedChatContext(params: {
  supabase: SupabaseClient;
  apiKey: string;
  embedModel: string;
  embedDim: number;
  userId: string;
  scopeType: 'note' | 'doubt' | 'topic' | 'home';
  scopeId: string | null;
  queryText: string;
}): Promise<ScopedChatContextResult> {
  const {
    supabase,
    apiKey,
    embedModel,
    embedDim,
    userId,
    scopeType,
    scopeId,
    queryText,
  } = params;

  const itemMap = new Map<string, ScopedContextItem>();
  const noteMap = new Map<string, ScopedContextNote>();
  let scopeLabel = 'Your notes';
  let scopeSummary: string | null = null;

  const addItem = (item: ScopedContextItem) => {
    if (itemMap.size >= 15) return;
    if (!itemMap.has(item.id)) {
      itemMap.set(item.id, item);
    }
    if (!noteMap.has(item.note_id)) {
      noteMap.set(item.note_id, {
        note_id: item.note_id,
        title: item.note_title,
        recorded_at: item.note_recorded_at,
      });
    }
  };

  // 1. Scope-specific items
  if (scopeType === 'note' && scopeId) {
    const { data: noteRow } = await supabase
      .from('notes')
      .select('id, title, clean_text, recorded_at')
      .eq('id', scopeId)
      .eq('user_id', userId)
      .maybeSingle();

    if (noteRow) {
      scopeLabel = noteRow.title;
      scopeSummary = noteRow.clean_text;
      noteMap.set(noteRow.id, {
        note_id: noteRow.id,
        title: noteRow.title,
        recorded_at: noteRow.recorded_at,
      });

      const { data: noteItems } = await supabase
        .from('items')
        .select('id, note_id, type, text')
        .eq('note_id', scopeId)
        .eq('user_id', userId)
        .neq('status', 'superseded');

      for (const it of noteItems ?? []) {
        addItem({
          id: it.id,
          note_id: it.note_id,
          type: it.type,
          text: it.text,
          note_title: noteRow.title,
          note_recorded_at: noteRow.recorded_at,
        });
      }
    }
  } else if (scopeType === 'topic' && scopeId) {
    const { data: topicRow } = await supabase
      .from('topics')
      .select('id, name, summary')
      .eq('id', scopeId)
      .eq('user_id', userId)
      .maybeSingle();

    if (topicRow) {
      scopeLabel = topicRow.name;
      scopeSummary = topicRow.summary;

      const { data: topicItems } = await supabase
        .from('items')
        .select('id, note_id, type, text, notes!inner(title, recorded_at)')
        .eq('topic_id', scopeId)
        .eq('user_id', userId)
        .neq('status', 'superseded')
        .order('created_at', { ascending: false })
        .limit(10);

      for (const row of topicItems ?? []) {
        const noteMeta = Array.isArray(row.notes) ? row.notes[0] : row.notes;
        if (noteMeta) {
          addItem({
            id: row.id,
            note_id: row.note_id,
            type: row.type,
            text: row.text,
            note_title: noteMeta.title,
            note_recorded_at: noteMeta.recorded_at,
          });
        }
      }
    }
  } else if (scopeType === 'doubt' && scopeId) {
    const { data: doubtRow } = await supabase
      .from('items')
      .select('id, note_id, type, text, topic_id, notes!inner(title, recorded_at)')
      .eq('id', scopeId)
      .eq('user_id', userId)
      .maybeSingle();

    if (doubtRow) {
      scopeLabel = doubtRow.text;
      const doubtNote = Array.isArray(doubtRow.notes)
        ? doubtRow.notes[0]
        : doubtRow.notes;
      if (doubtNote) {
        addItem({
          id: doubtRow.id,
          note_id: doubtRow.note_id,
          type: doubtRow.type,
          text: doubtRow.text,
          note_title: doubtNote.title,
          note_recorded_at: doubtNote.recorded_at,
        });
      }

      if (doubtRow.topic_id) {
        const { data: topicRow } = await supabase
          .from('topics')
          .select('name, summary')
          .eq('id', doubtRow.topic_id)
          .maybeSingle();
        if (topicRow) {
          scopeSummary = topicRow.summary;
        }

        const { data: topicItems } = await supabase
          .from('items')
          .select('id, note_id, type, text, notes!inner(title, recorded_at)')
          .eq('topic_id', doubtRow.topic_id)
          .eq('user_id', userId)
          .neq('status', 'superseded')
          .limit(6);

        for (const row of topicItems ?? []) {
          const noteMeta = Array.isArray(row.notes) ? row.notes[0] : row.notes;
          if (noteMeta) {
            addItem({
              id: row.id,
              note_id: row.note_id,
              type: row.type,
              text: row.text,
              note_title: noteMeta.title,
              note_recorded_at: noteMeta.recorded_at,
            });
          }
        }
      }
    }
  }

  // 2. Top similar items from the learner's whole history via match_items
  if (itemMap.size < 15 && queryText.trim()) {
    const embedding = await embedQueryText(apiKey, embedModel, embedDim, queryText);
    if (embedding) {
      const { data: matches } = await supabase.rpc('match_items', {
        p_user_id: userId,
        p_query_embedding: JSON.stringify(embedding),
        p_before_timestamp: new Date(Date.now() + 60_000).toISOString(),
        p_limit: 10,
      });

      for (const row of matches ?? []) {
        if (itemMap.size >= 15) break;
        addItem({
          id: row.id,
          note_id: row.note_id,
          type: row.type,
          text: row.text,
          note_title: row.note_title,
          note_recorded_at: row.note_recorded_at,
        });
      }
    }
  }

  // 3. For home scope if still sparse, include most recent items
  if (scopeType === 'home' && itemMap.size < 8) {
    const { data: recent } = await supabase
      .from('items')
      .select('id, note_id, type, text, notes!inner(title, recorded_at)')
      .eq('user_id', userId)
      .neq('status', 'superseded')
      .order('created_at', { ascending: false })
      .limit(10);

    for (const row of recent ?? []) {
      if (itemMap.size >= 15) break;
      const noteMeta = Array.isArray(row.notes) ? row.notes[0] : row.notes;
      if (noteMeta) {
        addItem({
          id: row.id,
          note_id: row.note_id,
          type: row.type,
          text: row.text,
          note_title: noteMeta.title,
          note_recorded_at: noteMeta.recorded_at,
        });
      }
    }
  }

  return {
    scopeLabel,
    scopeSummary,
    items: Array.from(itemMap.values()),
    usedNotes: Array.from(noteMap.values()),
  };
}
