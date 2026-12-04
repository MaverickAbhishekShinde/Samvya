-- Samvya initial database schema
-- Embedding dimension: 768 (must match EMBED_DIM in Supabase Edge Function secrets)

create extension if not exists vector;

-- 1. Notes
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  recorded_at timestamptz not null,
  duration_sec integer not null check (duration_sec >= 0),
  title text not null,
  raw_transcript text not null,
  clean_text text not null
);

alter table public.notes enable row level security;

create policy "Users can view their own notes"
  on public.notes for select
  using (auth.uid() = user_id);

create policy "Users can insert their own notes"
  on public.notes for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own notes"
  on public.notes for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete their own notes"
  on public.notes for delete
  using (auth.uid() = user_id);

create index if not exists notes_user_recorded_idx
  on public.notes (user_id, recorded_at desc);

-- 2. Items (extracted from notes)
create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.notes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('learned', 'question', 'to_learn')),
  text text not null,
  source_quote text,
  status text not null default 'open' check (status in ('open', 'done', 'superseded')),
  reminder_at timestamptz,
  edited_by_user boolean not null default false,
  embedding vector(768),
  created_at timestamptz not null default now()
);

alter table public.items enable row level security;

create policy "Users can view their own items"
  on public.items for select
  using (auth.uid() = user_id);

create policy "Users can insert their own items"
  on public.items for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own items"
  on public.items for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete their own items"
  on public.items for delete
  using (auth.uid() = user_id);

create index if not exists items_user_note_idx
  on public.items (user_id, note_id);

create index if not exists items_user_status_idx
  on public.items (user_id, status);

create index if not exists items_embedding_hnsw_idx
  on public.items using hnsw (embedding vector_cosine_ops);

-- 3. Connections (between new items and earlier items)
create table if not exists public.connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  note_id uuid not null references public.notes(id) on delete cascade,
  new_item_id uuid not null references public.items(id) on delete cascade,
  old_item_id uuid not null references public.items(id) on delete cascade,
  kind text not null check (kind in ('changed_mind', 'possibly_resolved', 'recurring_doubt', 'builds_on')),
  explanation text not null,
  confidence double precision not null,
  user_response text,
  created_at timestamptz not null default now()
);

alter table public.connections enable row level security;

create policy "Users can view their own connections"
  on public.connections for select
  using (auth.uid() = user_id);

create policy "Users can insert their own connections"
  on public.connections for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own connections"
  on public.connections for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete their own connections"
  on public.connections for delete
  using (auth.uid() = user_id);

create index if not exists connections_user_note_idx
  on public.connections (user_id, note_id);

-- 4. Events (lightweight usage logging)
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  props jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.events enable row level security;

create policy "Users can view their own events"
  on public.events for select
  using (auth.uid() = user_id);

create policy "Users can insert their own events"
  on public.events for insert
  with check (auth.uid() = user_id);

create policy "Users can delete their own events"
  on public.events for delete
  using (auth.uid() = user_id);

create index if not exists events_user_created_idx
  on public.events (user_id, created_at desc);

-- 5. Vector similarity search over earlier items
create or replace function public.match_items(
  p_user_id uuid,
  p_query_embedding vector(768),
  p_before_timestamp timestamptz,
  p_limit integer default 5
)
returns table (
  id uuid,
  note_id uuid,
  type text,
  text text,
  status text,
  created_at timestamptz,
  note_title text,
  note_recorded_at timestamptz,
  similarity double precision
)
language sql
stable
security invoker
as $$
  select
    i.id,
    i.note_id,
    i.type,
    i.text,
    i.status,
    i.created_at,
    n.title as note_title,
    n.recorded_at as note_recorded_at,
    1 - (i.embedding <=> p_query_embedding) as similarity
  from public.items i
  join public.notes n on n.id = i.note_id
  where i.user_id = p_user_id
    and i.embedding is not null
    and n.recorded_at < p_before_timestamp
  order by i.embedding <=> p_query_embedding asc
  limit p_limit;
$$;
