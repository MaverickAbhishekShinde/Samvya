import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import type {
  ConversationRow,
  ItemRow,
  ItemType,
  TopicRow,
} from '@/types/database';

export interface TopicHubItem extends ItemRow {
  note_recorded_at: string;
}

export interface TopicHubData {
  topic: TopicRow;
  openDoubts: TopicHubItem[];
  recentNotes: TopicHubItem[];
  askTodos: TopicHubItem[];
  conversations: ConversationRow[];
}

export async function triggerTopicSummary(topicId: string): Promise<void> {
  if (!isSupabaseConfigured) return;
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) return;

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

  await fetch(`${supabaseUrl}/functions/v1/summarize-topic`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({ topic_id: topicId }),
  }).catch(() => {});
}

export async function fetchAllTopics(userId: string): Promise<TopicRow[]> {
  const { data, error } = await supabase
    .from('topics')
    .select('id, user_id, name, summary, summary_updated_at, created_at, last_activity_at')
    .eq('user_id', userId)
    .order('last_activity_at', { ascending: false });

  if (error) throw error;
  return (data ?? []) as TopicRow[];
}

export async function fetchTopicHub(
  topicId: string,
  userId: string
): Promise<TopicHubData | null> {
  const { data: topicData, error: topicError } = await supabase
    .from('topics')
    .select('id, user_id, name, summary, summary_updated_at, created_at, last_activity_at')
    .eq('id', topicId)
    .eq('user_id', userId)
    .maybeSingle();

  if (topicError) throw topicError;
  if (!topicData) return null;

  const [itemsRes, convsRes] = await Promise.all([
    supabase
      .from('items')
      .select(
        'id, note_id, user_id, type, text, source_quote, status, reminder_at, edited_by_user, topic_id, study_suggestions, source_conversation_id, created_at, notes(recorded_at)'
      )
      .eq('user_id', userId)
      .eq('topic_id', topicId)
      .neq('status', 'superseded')
      .order('created_at', { ascending: false }),
    supabase
      .from('conversations')
      .select('id, user_id, scope_type, scope_id, title, created_at, updated_at')
      .eq('user_id', userId)
      .eq('scope_type', 'topic')
      .eq('scope_id', topicId)
      .order('updated_at', { ascending: false }),
  ]);

  if (itemsRes.error) throw itemsRes.error;
  if (convsRes.error) throw convsRes.error;

  const mappedItems: TopicHubItem[] = ((itemsRes.data ?? []) as unknown as Array<
    ItemRow & { notes: { recorded_at: string } | { recorded_at: string }[] | null }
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
      topic_id: row.topic_id,
      study_suggestions: row.study_suggestions ?? null,
      source_conversation_id: row.source_conversation_id ?? null,
      created_at: row.created_at,
      note_recorded_at: noteMeta?.recorded_at ?? row.created_at,
    };
  });

  // Never list note-based 'todo' items as separate rows, except items explicitly saved from Ask
  const openDoubts = mappedItems.filter(
    (it) => it.type === 'doubt' && it.status === 'open'
  );
  const recentNotes = mappedItems.filter((it) => it.type === 'note');
  const askTodos = mappedItems.filter(
    (it) => it.type === 'todo' && Boolean(it.source_conversation_id)
  );

  return {
    topic: topicData as TopicRow,
    openDoubts,
    recentNotes,
    askTodos,
    conversations: (convsRes.data ?? []) as ConversationRow[],
  };
}

export async function createTopic(userId: string, name: string): Promise<TopicRow> {
  const cleanName = name.trim().split(/\s+/).slice(0, 3).join(' ');
  const { data, error } = await supabase
    .from('topics')
    .insert({
      user_id: userId,
      name: cleanName,
      last_activity_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error || !data) throw error ?? new Error('Could not create topic');

  await supabase.from('events').insert({
    user_id: userId,
    name: 'topic_created',
    props: { topic_id: data.id, name: data.name },
  });

  return data as TopicRow;
}

export async function renameTopic(topicId: string, name: string): Promise<void> {
  const cleanName = name.trim();
  if (!cleanName) return;
  const { error } = await supabase
    .from('topics')
    .update({ name: cleanName })
    .eq('id', topicId);
  if (error) throw error;
}

export async function deleteTopic(topicId: string): Promise<void> {
  // items.topic_id has on delete set null, so items are kept and unlinked
  const { error } = await supabase.from('topics').delete().eq('id', topicId);
  if (error) throw error;
}

export async function moveItemToTopic(params: {
  itemId: string;
  itemType: ItemType;
  previousTopicId: string | null;
  nextTopicId: string | null;
}): Promise<void> {
  const { itemId, itemType, previousTopicId, nextTopicId } = params;
  if (previousTopicId === nextTopicId) return;

  const { error } = await supabase
    .from('items')
    .update({ topic_id: nextTopicId })
    .eq('id', itemId);
  if (error) throw error;

  if (nextTopicId) {
    await supabase
      .from('topics')
      .update({ last_activity_at: new Date().toISOString() })
      .eq('id', nextTopicId);
  }

  if (itemType === 'note') {
    if (previousTopicId) {
      triggerTopicSummary(previousTopicId);
    }
    if (nextTopicId) {
      triggerTopicSummary(nextTopicId);
    }
  }
}
