export type ItemType = 'note' | 'doubt' | 'todo';
export type ItemStatus = 'open' | 'done' | 'superseded';
export type ConnectionKind =
  | 'changed_mind'
  | 'possibly_resolved'
  | 'recurring_doubt'
  | 'builds_on';

export type ConversationScopeType = 'note' | 'doubt' | 'topic' | 'home';

export interface StudySuggestion {
  concept: string;
  reason: string;
}

export interface NoteRow {
  id: string;
  user_id: string;
  created_at: string;
  recorded_at: string;
  duration_sec: number;
  title: string;
  raw_transcript: string;
  clean_text: string;
  clean_text_edited?: boolean;
}

export interface TopicRow {
  id: string;
  user_id: string;
  name: string;
  summary: string | null;
  summary_updated_at: string | null;
  created_at: string;
  last_activity_at: string;
}

export interface ItemRow {
  id: string;
  note_id: string | null;
  user_id: string;
  type: ItemType;
  text: string;
  source_quote: string | null;
  status: ItemStatus;
  reminder_at: string | null;
  edited_by_user: boolean;
  topic_id: string | null;
  study_suggestions: StudySuggestion[] | null;
  answered_at?: string | null;
  resolved_via?: 'ask' | 'manual' | null;
  last_asked_at?: string | null;
  source_conversation_id?: string | null;
  created_at: string;
}

export interface ConnectionRow {
  id: string;
  user_id: string;
  note_id: string;
  new_item_id: string;
  old_item_id: string;
  kind: ConnectionKind;
  explanation: string;
  confidence: number;
  user_response: string | null;
  created_at: string;
}

export interface ConversationRow {
  id: string;
  user_id: string;
  scope_type: ConversationScopeType;
  scope_id: string | null;
  title: string | null;
  summary: string | null;
  created_at: string;
  updated_at: string;
}

export interface MessageSource {
  item_id: string;
  note_id: string;
  quote: string;
  date: string;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  sources: MessageSource[];
  created_at: string;
}
