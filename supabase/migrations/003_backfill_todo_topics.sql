-- One-time safe backfill: create/link topics for existing todo items where topic_id is null
-- Does not delete or modify any other rows or columns.

do $$
declare
  rec record;
  v_clean text;
  v_words text[];
  v_topic_name text;
  v_topic_id uuid;
begin
  for rec in
    select i.id as item_id, i.user_id, i.text, n.recorded_at
    from public.items i
    join public.notes n on n.id = i.note_id
    where i.type = 'todo'
      and i.topic_id is null
    order by n.recorded_at asc
  loop
    v_clean := trim(both ' .?!' from rec.text);
    v_clean := regexp_replace(
      v_clean,
      '^(i\s+(need|want)\s+to\s+|need\s+to\s+|want\s+to\s+)?(learn\s+how\s+to\s+|learn\s+about\s+|learn\s+|study\s+|read\s+about\s+|read\s+|understand\s+|practice\s+|explore\s+|how\s+to\s+|cook\s+|make\s+)+',
      '',
      'i'
    );
    v_clean := trim(v_clean);
    if v_clean = '' then
      v_clean := trim(both ' .?!' from rec.text);
    end if;

    v_words := regexp_split_to_array(v_clean, '\s+');
    if array_length(v_words, 1) is null or array_length(v_words, 1) = 0 then
      v_topic_name := 'General';
    else
      v_topic_name := array_to_string(v_words[1:least(3, array_length(v_words, 1))], ' ');
      v_topic_name := upper(left(v_topic_name, 1)) || substr(v_topic_name, 2);
    end if;

    select t.id into v_topic_id
    from public.topics t
    where t.user_id = rec.user_id
      and lower(t.name) = lower(v_topic_name)
    limit 1;

    if v_topic_id is null then
      insert into public.topics (user_id, name, last_activity_at)
      values (rec.user_id, v_topic_name, rec.recorded_at)
      returning id into v_topic_id;
    end if;

    update public.items
    set topic_id = v_topic_id
    where id = rec.item_id
      and topic_id is null;
  end loop;
end $$;
