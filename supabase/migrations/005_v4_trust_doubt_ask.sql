-- Samvya v4 schema migration (safe for existing data; covers Phases A-C)

-- 1. Notes: track whether user edited clean_text
alter table public.notes
  add column if not exists clean_text_edited boolean not null default false;

-- 2. Items: doubt lifecycle & Ask-originated items
alter table public.items
  add column if not exists answered_at timestamptz;

alter table public.items
  add column if not exists resolved_via text;

alter table public.items
  drop constraint if exists items_resolved_via_check;

alter table public.items
  add constraint items_resolved_via_check check (resolved_via in ('ask', 'manual'));

alter table public.items
  add column if not exists last_asked_at timestamptz;

alter table public.items
  add column if not exists source_conversation_id uuid references public.conversations(id) on delete set null;

-- Allow items saved directly from Ask (no source note)
alter table public.items
  alter column note_id drop not null;
