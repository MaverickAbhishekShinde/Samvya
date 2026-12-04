export type ItemType = 'learned' | 'question' | 'to_learn';
export type ItemStatus = 'open' | 'done' | 'superseded';
export type ConnectionKind =
  | 'changed_mind'
  | 'possibly_resolved'
  | 'recurring_doubt'
  | 'builds_on';

export interface NoteRow {
  id: string;
  user_id: string;
  created_at: string;
  recorded_at: string;
  duration_sec: number;
  title: string;
  raw_transcript: string;
  clean_text: string;
}

export interface ItemRow {
  id: string;
  note_id: string;
  user_id: string;
  type: ItemType;
  text: string;
  source_quote: string | null;
  status: ItemStatus;
  reminder_at: string | null;
  edited_by_user: boolean;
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
