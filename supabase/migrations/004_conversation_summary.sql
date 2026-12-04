-- Migration 004: Rolling summary for long conversations
alter table public.conversations
  add column if not exists summary text;
