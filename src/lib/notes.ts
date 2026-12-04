import { supabase } from '@/lib/supabase';
import type { ItemRow, ItemStatus, ItemType, NoteRow } from '@/types/database';

export interface NoteListItem extends NoteRow {
  counts: {
    learned: number;
    question: number;
    to_learn: number;
  };
}

export interface NoteDetail {
  note: NoteRow;
  items: ItemRow[];
}

export interface SavedItemRow extends ItemRow {
  note_title: string;
  note_recorded_at: string;
}

interface RawNoteWithItems extends NoteRow {
  items: { type: ItemType }[] | null;
}

export async function fetchUserNotes(userId: string): Promise<NoteListItem[]> {
  const { data, error } = await supabase
    .from('notes')
    .select('id, user_id, created_at, recorded_at, duration_sec, title, raw_transcript, clean_text, items(type)')
    .eq('user_id', userId)
    .order('recorded_at', { ascending: false });

  if (error) {
    throw error;
  }

  return ((data ?? []) as RawNoteWithItems[]).map((row) => {
    const counts = { learned: 0, question: 0, to_learn: 0 };
    for (const item of row.items ?? []) {
      if (item.type === 'learned') counts.learned += 1;
      else if (item.type === 'question') counts.question += 1;
      else if (item.type === 'to_learn') counts.to_learn += 1;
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
    .select('id, note_id, user_id, type, text, source_quote, status, reminder_at, edited_by_user, created_at')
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

export async function updateItemStatus(itemId: string, status: ItemStatus): Promise<void> {
  const { error } = await supabase
    .from('items')
    .update({ status })
    .eq('id', itemId);
  if (error) throw error;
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

export async function fetchSavedItems(userId: string): Promise<SavedItemRow[]> {
  const { data, error } = await supabase
    .from('items')
    .select(
      'id, note_id, user_id, type, text, source_quote, status, reminder_at, edited_by_user, created_at, notes!inner(title, recorded_at)'
    )
    .eq('user_id', userId)
    .in('type', ['question', 'to_learn'])
    .neq('status', 'superseded')
    .order('created_at', { ascending: false });

  if (error) throw error;

  return ((data ?? []) as unknown as Array<
    ItemRow & { notes: { title: string; recorded_at: string } | { title: string; recorded_at: string }[] }
  >).map((row) => {
    const noteMeta = Array.isArray(row.notes) ? row.notes[0] : row.notes;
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
      created_at: row.created_at,
      note_title: noteMeta?.title ?? '',
      note_recorded_at: noteMeta?.recorded_at ?? row.created_at,
    };
  });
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
  const { error: notesError } = await supabase
    .from('notes')
    .delete()
    .eq('user_id', userId);
  if (notesError) throw notesError;

  const { error: eventsError } = await supabase
    .from('events')
    .delete()
    .eq('user_id', userId);
  if (eventsError) throw eventsError;
}
