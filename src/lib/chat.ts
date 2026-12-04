import AsyncStorage from '@react-native-async-storage/async-storage';
import { File } from 'expo-file-system';

import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import type {
  ConversationRow,
  ConversationScopeType,
  ItemType,
  MessageRow,
} from '@/types/database';

const TALKBACK_IDS_KEY = 'samvya_talkback_conversation_ids_v1';

export interface WrapUpItemDraft {
  type: ItemType;
  text: string;
  source_quote: string | null;
  topic_id: string | null;
}

export interface UsedContextNote {
  note_id: string;
  title: string;
  recorded_at: string;
}

export interface ConversationWithPreview extends ConversationRow {
  preview: string | null;
}

export async function getOrCreateScopedConversation(params: {
  userId: string;
  scopeType: ConversationScopeType;
  scopeId: string | null;
}): Promise<ConversationRow> {
  const { userId, scopeType, scopeId } = params;

  let query = supabase
    .from('conversations')
    .select('id, user_id, scope_type, scope_id, title, created_at, updated_at')
    .eq('user_id', userId)
    .eq('scope_type', scopeType)
    .order('updated_at', { ascending: false })
    .limit(1);

  if (scopeId) {
    query = query.eq('scope_id', scopeId);
  } else {
    query = query.is('scope_id', null);
  }

  const { data: existing } = await query;
  if (existing && existing.length > 0) {
    return existing[0] as ConversationRow;
  }

  return createScopedConversation({ userId, scopeType, scopeId });
}

export async function createScopedConversation(params: {
  userId: string;
  scopeType: ConversationScopeType;
  scopeId: string | null;
}): Promise<ConversationRow> {
  const { userId, scopeType, scopeId } = params;
  const { data, error } = await supabase
    .from('conversations')
    .insert({
      user_id: userId,
      scope_type: scopeType,
      scope_id: scopeId,
    })
    .select()
    .single();

  if (error || !data) throw error ?? new Error('Could not start conversation');

  await supabase.from('events').insert({
    user_id: userId,
    name: 'conversation_started',
    props: { conversation_id: data.id, scope_type: scopeType, scope_id: scopeId },
  });

  return data as ConversationRow;
}

export async function fetchConversationDetail(conversationId: string): Promise<{
  conversation: ConversationRow;
  messages: MessageRow[];
} | null> {
  const { data: conv, error: convError } = await supabase
    .from('conversations')
    .select('id, user_id, scope_type, scope_id, title, summary, created_at, updated_at')
    .eq('id', conversationId)
    .maybeSingle();

  if (convError) throw convError;
  if (!conv) return null;

  const { data: msgs, error: msgsError } = await supabase
    .from('messages')
    .select('id, conversation_id, user_id, role, content, sources, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });

  if (msgsError) throw msgsError;

  return {
    conversation: conv as ConversationRow,
    messages: (msgs ?? []) as MessageRow[],
  };
}

export async function fetchTopicConversationsWithPreview(
  userId: string,
  topicId: string
): Promise<ConversationWithPreview[]> {
  const { data: convs, error } = await supabase
    .from('conversations')
    .select('id, user_id, scope_type, scope_id, title, summary, created_at, updated_at')
    .eq('user_id', userId)
    .eq('scope_type', 'topic')
    .eq('scope_id', topicId)
    .order('updated_at', { ascending: false });

  if (error) throw error;
  const list = (convs ?? []) as ConversationRow[];
  if (list.length === 0) return [];

  const { data: latestMsgs } = await supabase
    .from('messages')
    .select('conversation_id, content, created_at')
    .in(
      'conversation_id',
      list.map((c) => c.id)
    )
    .order('created_at', { ascending: false });

  const previewMap = new Map<string, string>();
  for (const m of (latestMsgs ?? []) as Array<{
    conversation_id: string;
    content: string;
  }>) {
    if (!previewMap.has(m.conversation_id)) {
      previewMap.set(m.conversation_id, m.content);
    }
  }

  return list.map((c) => ({
    ...c,
    preview: previewMap.get(c.id) ?? null,
  }));
}

export async function renameConversation(
  conversationId: string,
  title: string
): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) return;
  const { error } = await supabase
    .from('conversations')
    .update({ title: trimmed })
    .eq('id', conversationId);
  if (error) throw error;
}

export async function deleteConversation(conversationId: string): Promise<void> {
  const { error } = await supabase
    .from('conversations')
    .delete()
    .eq('id', conversationId);
  if (error) throw error;
}

export async function sendChatReply(params: {
  conversationId: string;
  message: string;
  skipSaveUser?: boolean;
  mode?: 'voice' | 'text';
}): Promise<{
  message: MessageRow;
  title: string | null;
  usedNotes: UsedContextNote[];
  focusTopic: { id: string; name: string } | null;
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

  const res = await fetch(`${supabaseUrl}/functions/v1/chat-reply`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({
      conversation_id: params.conversationId,
      message: params.message,
      skip_save_user: Boolean(params.skipSaveUser),
      mode: params.mode ?? 'text',
    }),
  });

  console.log(`[timing] chat-reply round-trip: ${Date.now() - startedAtMs}ms (status=${res.status})`);

  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.message) {
    throw new Error(data?.error || "Couldn't answer. Try again");
  }

  return {
    message: data.message as MessageRow,
    title: (data.title as string | null) ?? null,
    usedNotes: (data.used_notes as UsedContextNote[]) ?? [],
    focusTopic: (data.focus_topic as { id: string; name: string } | null) ?? null,
  };
}

export async function registerTalkBackConversationId(id: string): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(TALKBACK_IDS_KEY);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    if (!list.includes(id)) {
      await AsyncStorage.setItem(
        TALKBACK_IDS_KEY,
        JSON.stringify([id, ...list].slice(0, 100))
      );
    }
  } catch {
    // Ignore storage errors
  }
}

export async function fetchTalkBackConversations(
  userId: string
): Promise<ConversationWithPreview[]> {
  let trackedIds: string[] = [];
  try {
    const raw = await AsyncStorage.getItem(TALKBACK_IDS_KEY);
    if (raw) trackedIds = JSON.parse(raw) as string[];
  } catch {
    trackedIds = [];
  }

  let query = supabase
    .from('conversations')
    .select('id, user_id, scope_type, scope_id, title, summary, created_at, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(50);

  if (trackedIds.length > 0) {
    query = query.or(`scope_type.eq.home,id.in.(${trackedIds.join(',')})`);
  } else {
    query = query.eq('scope_type', 'home');
  }

  const { data: convs, error } = await query;
  if (error) throw error;
  const list = (convs ?? []) as ConversationRow[];
  if (list.length === 0) return [];

  const { data: latestMsgs } = await supabase
    .from('messages')
    .select('conversation_id, content, created_at')
    .in(
      'conversation_id',
      list.map((c) => c.id)
    )
    .order('created_at', { ascending: false });

  const previewMap = new Map<string, string>();
  for (const m of (latestMsgs ?? []) as Array<{
    conversation_id: string;
    content: string;
  }>) {
    if (!previewMap.has(m.conversation_id)) {
      previewMap.set(m.conversation_id, m.content);
    }
  }

  // Only show conversations that have at least 1 message
  return list
    .filter((c) => previewMap.has(c.id))
    .map((c) => ({
      ...c,
      preview: previewMap.get(c.id) ?? null,
    }));
}

export async function previewConversationWrapUp(conversationId: string): Promise<{
  hasItems: boolean;
  title: string;
  cleanText: string;
  items: WrapUpItemDraft[];
}> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Session expired.');

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

  const res = await fetch(`${supabaseUrl}/functions/v1/wrap-up-conversation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({ conversation_id: conversationId, commit: false }),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Could not wrap up conversation.');
  }

  return {
    hasItems: Boolean(data?.has_items),
    title: (data?.title as string) ?? 'Talk back note',
    cleanText: (data?.clean_text as string) ?? '',
    items: (data?.items as WrapUpItemDraft[]) ?? [],
  };
}

export async function commitConversationWrapUp(params: {
  conversationId: string;
  title: string;
  cleanText: string;
  items: WrapUpItemDraft[];
}): Promise<string | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Session expired.');

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

  const res = await fetch(`${supabaseUrl}/functions/v1/wrap-up-conversation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({
      conversation_id: params.conversationId,
      commit: true,
      title: params.title,
      clean_text: params.cleanText,
      items: params.items,
    }),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Could not save items.');
  }
  return (data?.note_id as string | null) ?? null;
}

export async function transcribeChatAudio(fileUri: string): Promise<string> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase is not configured.');
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Session expired.');
  }

  const file = new File(fileUri);
  const audioBase64 = await file.base64();
  try {
    if (file.exists) file.delete();
  } catch {
    // Ignore temp file cleanup errors
  }

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

  const res = await fetch(`${supabaseUrl}/functions/v1/transcribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({
      audio_base64: audioBase64,
      mime_type: 'audio/mp4',
    }),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Could not transcribe audio.');
  }

  return (data?.transcript as string | undefined) ?? '';
}

export async function logListenTapped(
  userId: string,
  messageId: string
): Promise<void> {
  await supabase.from('events').insert({
    user_id: userId,
    name: 'listen_tapped',
    props: { message_id: messageId },
  });
}
