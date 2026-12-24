import { supabase } from '@/lib/supabase';
import type { ItemRow, ItemStatus, ItemType, NoteRow, TopicRow } from '@/types/database';

export interface NoteListItem extends NoteRow {
  counts: {
    note: number;
    doubt: number;
    todo: number;
  };
}

export interface NoteDetail {
  note: NoteRow;
  items: ItemRow[];
}

export interface TopicListItem extends TopicRow {
  noteCount: number;
  doubtCount: number;
}

export interface DoubtListItem extends ItemRow {
  note_title: string;
  note_recorded_at: string;
  topic_name: string | null;
}

interface RawNoteWithItems extends NoteRow {
  items: { type: ItemType }[] | null;
}

export async function fetchUserNotes(userId: string): Promise<NoteListItem[]> {
  const { data, error } = await supabase
    .from('notes')
    .select(
      'id, user_id, created_at, recorded_at, duration_sec, title, raw_transcript, clean_text, items(type)'
    )
    .eq('user_id', userId)
    .order('recorded_at', { ascending: false });

  if (error) {
    throw error;
  }

  return ((data ?? []) as RawNoteWithItems[]).map((row) => {
    const counts = { note: 0, doubt: 0, todo: 0 };
    for (const item of row.items ?? []) {
      if (item.type === 'note') counts.note += 1;
      else if (item.type === 'doubt') counts.doubt += 1;
      else if (item.type === 'todo') counts.todo += 1;
    }
    return {
      id: row.id,
      user_id: row.user_id,
      created_at: row.created_at,
      recorded_at: row.recorded_at,
      duration_sec: row.duration_sec,
      title: row.title,
      raw_transcript: row.raw_transcript,
      clean_text: row.clean_text,
      counts,
    };
  });
}

export async function fetchTopicsWithCounts(userId: string): Promise<TopicListItem[]> {
  const { data: topicsData, error: topicsError } = await supabase
    .from('topics')
    .select('id, user_id, name, summary, summary_updated_at, created_at, last_activity_at')
    .eq('user_id', userId)
    .order('last_activity_at', { ascending: false });

  if (topicsError) throw topicsError;

  const topics = (topicsData ?? []) as TopicRow[];
  if (topics.length === 0) return [];

  const { data: itemsData, error: itemsError } = await supabase
    .from('items')
    .select('topic_id, type, status')
    .eq('user_id', userId)
    .not('topic_id', 'is', null)
    .neq('status', 'superseded');

  if (itemsError) throw itemsError;

  const countsByTopic = new Map<string, { noteCount: number; doubtCount: number }>();
  for (const row of (itemsData ?? []) as Array<{
    topic_id: string | null;
    type: ItemType;
    status: ItemStatus;
  }>) {
    if (!row.topic_id) continue;
    const entry = countsByTopic.get(row.topic_id) ?? { noteCount: 0, doubtCount: 0 };
    if (row.type === 'note') entry.noteCount += 1;
    else if (row.type === 'doubt' && row.status === 'open') entry.doubtCount += 1;
    countsByTopic.set(row.topic_id, entry);
  }

  return topics.map((t) => {
    const counts = countsByTopic.get(t.id) ?? { noteCount: 0, doubtCount: 0 };
    return {
      ...t,
      noteCount: counts.noteCount,
      doubtCount: counts.doubtCount,
    };
  });
}

export async function fetchDoubtItems(userId: string): Promise<DoubtListItem[]> {
  const { data, error } = await supabase
    .from('items')
    .select(
      'id, note_id, user_id, type, text, source_quote, status, reminder_at, edited_by_user, topic_id, study_suggestions, answered_at, resolved_via, last_asked_at, source_conversation_id, created_at, notes(title, recorded_at), topics(name)'
    )
    .eq('user_id', userId)
    .eq('type', 'doubt')
    .neq('status', 'superseded')
    .order('created_at', { ascending: false });

  if (error) throw error;

  return ((data ?? []) as unknown as Array<
    ItemRow & {
      notes: { title: string; recorded_at: string } | { title: string; recorded_at: string }[] | null;
      topics: { name: string } | { name: string }[] | null;
    }
  >).map((row) => {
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
      answered_at: row.answered_at ?? null,
      resolved_via: row.resolved_via ?? null,
      last_asked_at: row.last_asked_at ?? null,
      source_conversation_id: row.source_conversation_id ?? null,
      created_at: row.created_at,
      note_title: noteMeta?.title ?? '',
      note_recorded_at: noteMeta?.recorded_at ?? row.created_at,
      topic_name: topicMeta?.name ?? null,
    };
  });
}

export async function fetchNoteDetail(noteId: string): Promise<NoteDetail | null> {
  const { data: noteData, error: noteError } = await supabase
    .from('notes')
    .select('id, user_id, created_at, recorded_at, duration_sec, title, raw_transcript, clean_text')
    .eq('id', noteId)
    .maybeSingle();

  if (noteError) throw noteError;
  if (!noteData) return null;

  const { data: itemsData, error: itemsError } = await supabase
    .from('items')
    .select(
      'id, note_id, user_id, type, text, source_quote, status, reminder_at, edited_by_user, topic_id, study_suggestions, created_at'
    )
    .eq('note_id', noteId)
    .order('created_at', { ascending: true });

  if (itemsError) throw itemsError;

  return {
    note: noteData as NoteRow,
    items: (itemsData ?? []) as ItemRow[],
  };
}

export async function updateNoteTitle(noteId: string, title: string): Promise<void> {
  const { error } = await supabase
    .from('notes')
    .update({ title: title.trim() })
    .eq('id', noteId);
  if (error) throw error;
}

export async function updateNoteCleanText(params: {
  noteId: string;
  userId: string;
  cleanText: string;
  items: ItemRow[];
}): Promise<string[]> {
  const trimmed = params.cleanText.trim();
  const { error } = await supabase
    .from('notes')
    .update({ clean_text: trimmed, clean_text_edited: true })
    .eq('id', params.noteId);
  if (error) throw error;

  const clearedQuoteIds: string[] = [];
  for (const item of params.items) {
    if (item.source_quote && !trimmed.includes(item.source_quote)) {
      clearedQuoteIds.push(item.id);
    }
  }

  if (clearedQuoteIds.length > 0) {
    await supabase
      .from('items')
      .update({ source_quote: null })
      .in('id', clearedQuoteIds);
  }

  await supabase.from('events').insert({
    user_id: params.userId,
    name: 'clean_text_edited',
    props: { note_id: params.noteId },
  });

  return clearedQuoteIds;
}

export async function updateItemText(
  itemId: string,
  userId: string,
  text: string
): Promise<void> {
  const { error } = await supabase
    .from('items')
    .update({ text: text.trim(), edited_by_user: true })
    .eq('id', itemId);
  if (error) throw error;

  await supabase.from('events').insert({
    user_id: userId,
    name: 'item_edited',
    props: { item_id: itemId },
  });
}

export async function updateItemType(
  itemId: string,
  userId: string,
  fromType: ItemType,
  toType: ItemType,
  itemText: string
): Promise<void> {
  if (fromType === toType) return;
  const { error } = await supabase
    .from('items')
    .update({ type: toType })
    .eq('id', itemId);
  if (error) throw error;

  await supabase.from('events').insert({
    user_id: userId,
    name: 'type_changed',
    props: {
      item_id: itemId,
      from_type: fromType,
      to_type: toType,
      item_text: itemText,
    },
  });
}

export async function updateItemStatus(itemId: string, status: ItemStatus): Promise<void> {
  const { error } = await supabase
    .from('items')
    .update({ status })
    .eq('id', itemId);
  if (error) throw error;
}

export async function resolveDoubt(params: {
  itemId: string;
  userId: string;
  via: 'ask' | 'manual';
}): Promise<string> {
  const answeredAt = new Date().toISOString();
  const { error } = await supabase
    .from('items')
    .update({
      status: 'done',
      answered_at: answeredAt,
      resolved_via: params.via,
    })
    .eq('id', params.itemId);
  if (error) throw error;

  await supabase.from('events').insert({
    user_id: params.userId,
    name: 'doubt_resolved',
    props: { via: params.via, item_id: params.itemId },
  });

  return answeredAt;
}

export async function reopenDoubt(itemId: string): Promise<void> {
  const { error } = await supabase
    .from('items')
    .update({
      status: 'open',
      answered_at: null,
      resolved_via: null,
    })
    .eq('id', itemId);
  if (error) throw error;
}

export async function markDoubtAskedNow(itemId: string): Promise<string> {
  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from('items')
    .update({ last_asked_at: nowIso })
    .eq('id', itemId);
  if (error) throw error;
  return nowIso;
}

export function pickNextDoubtToAsk(openDoubts: DoubtListItem[]): DoubtListItem | null {
  if (openDoubts.length === 0) return null;
  const sortedOldestFirst = [...openDoubts].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const eligible = sortedOldestFirst.find(
    (d) => !d.last_asked_at || new Date(d.last_asked_at).getTime() < cutoff
  );
  return eligible ?? sortedOldestFirst[0];
}

export async function updateItemReminder(
  itemId: string,
  userId: string,
  reminderAt: string | null
): Promise<void> {
  const { error } = await supabase
    .from('items')
    .update({ reminder_at: reminderAt })
    .eq('id', itemId);
  if (error) throw error;

  if (reminderAt) {
    await supabase.from('events').insert({
      user_id: userId,
      name: 'reminder_set',
      props: { item_id: itemId, reminder_at: reminderAt },
    });
  }
}

export async function deleteItem(itemId: string, userId: string): Promise<void> {
  const { error } = await supabase.from('items').delete().eq('id', itemId);
  if (error) throw error;

  await supabase.from('events').insert({
    user_id: userId,
    name: 'item_deleted',
    props: { item_id: itemId },
  });
}

export async function deleteAllUserData(userId: string): Promise<void> {
  // Delete items explicitly too so items with note_id = null (saved from Ask) are removed
  const { error: itemsError } = await supabase
    .from('items')
    .delete()
    .eq('user_id', userId);
  if (itemsError) throw itemsError;

  const { error: notesError } = await supabase
    .from('notes')
    .delete()
    .eq('user_id', userId);
  if (notesError) throw notesError;

  const { error: topicsError } = await supabase
    .from('topics')
    .delete()
    .eq('user_id', userId);
  if (topicsError) throw topicsError;

  const { error: convError } = await supabase
    .from('conversations')
    .delete()
    .eq('user_id', userId);
  if (convError) throw convError;

  const { error: eventsError } = await supabase
    .from('events')
    .delete()
    .eq('user_id', userId);
  if (eventsError) throw eventsError;
}
