-- Samvya v2 schema migration (safe for existing data)

-- 1. Topics table
create table if not exists public.topics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  summary text,
  summary_updated_at timestamptz,
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now()
);

alter table public.topics enable row level security;

create policy "Users can view their own topics"
  on public.topics for select
  using (auth.uid() = user_id);

create policy "Users can insert their own topics"
  on public.topics for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own topics"
  on public.topics for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete their own topics"
  on public.topics for delete
  using (auth.uid() = user_id);

create index if not exists topics_user_activity_idx
  on public.topics (user_id, last_activity_at desc);

-- 2. Migrate items.type safely (learned->note, question->doubt, to_learn->todo)
alter table public.items
  drop constraint if exists items_type_check;

update public.items set type = 'note' where type = 'learned';
update public.items set type = 'doubt' where type = 'question';
update public.items set type = 'todo' where type = 'to_learn';

alter table public.items
  add constraint items_type_check check (type in ('note', 'doubt', 'todo'));

alter table public.items
  add column if not exists topic_id uuid references public.topics(id) on delete set null;

alter table public.items
  add column if not exists study_suggestions jsonb;

create index if not exists items_user_topic_idx
  on public.items (user_id, topic_id);

-- 3. Conversations table
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  scope_type text not null check (scope_type in ('note', 'doubt', 'topic', 'home')),
  scope_id uuid,
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.conversations enable row level security;

create policy "Users can view their own conversations"
  on public.conversations for select
  using (auth.uid() = user_id);

create policy "Users can insert their own conversations"
  on public.conversations for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own conversations"
  on public.conversations for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete their own conversations"
  on public.conversations for delete
  using (auth.uid() = user_id);

create index if not exists conversations_user_scope_idx
  on public.conversations (user_id, scope_type, scope_id, updated_at desc);

-- 4. Messages table
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  sources jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.messages enable row level security;

create policy "Users can view their own messages"
  on public.messages for select
  using (auth.uid() = user_id);

create policy "Users can insert their own messages"
  on public.messages for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own messages"
  on public.messages for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users can delete their own messages"
  on public.messages for delete
  using (auth.uid() = user_id);

create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at asc);
