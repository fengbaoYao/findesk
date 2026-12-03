-- Notebook rows are readable only by their owners. Mutation and metering go
-- through the application with a server-only credential.
create table public.fb_notebooks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  description text,
  status text not null default 'active' check (status in ('active', 'archived')),
  selected_source_ids uuid[] not null default '{}',
  source_count integer not null default 0 check (source_count between 0 and 12),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);

create table public.fb_notebook_sources (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  notebook_id uuid not null,
  url text not null,
  title text not null,
  status text not null check (status in ('ready', 'partial', 'unavailable')),
  content text not null default '' check (char_length(content) <= 25000),
  excerpt text not null default '',
  gaps jsonb not null default '[]',
  locations jsonb not null default '[]',
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (notebook_id, url),
  foreign key (notebook_id, owner_id) references public.fb_notebooks(id, owner_id) on delete cascade
);

create table public.fb_notebook_messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  notebook_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null default '',
  citations jsonb not null default '[]',
  status text not null check (status in ('streaming', 'completed', 'failed', 'cancelled')),
  request_id text,
  query text,
  source_ids uuid[],
  evidence jsonb not null default '[]',
  model text,
  attempt_id uuid,
  lease_until timestamptz,
  reservation_id uuid,
  created_at timestamptz not null default now(),
  unique (notebook_id, request_id),
  unique (id, notebook_id, owner_id),
  foreign key (notebook_id, owner_id) references public.fb_notebooks(id, owner_id) on delete cascade
);

create table public.fb_notebook_notes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  notebook_id uuid not null,
  message_id uuid not null unique,
  title text not null,
  content text not null,
  citations jsonb not null default '[]',
  created_at timestamptz not null default now(),
  foreign key (message_id, notebook_id, owner_id)
    references public.fb_notebook_messages(id, notebook_id, owner_id) on delete cascade
);

create table public.fb_notebook_usage (
  owner_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('search', 'fetch', 'plan')),
  call_count integer not null,
  primary key (owner_id, day, kind)
);

create index on public.fb_notebooks(owner_id, updated_at desc);
create index on public.fb_notebook_messages(notebook_id, created_at);
create index on public.fb_notebook_messages(lease_until) where status = 'streaming';
create index on public.fb_notebook_notes(notebook_id, created_at);

do $$
declare t text;
begin
  foreach t in array array['fb_notebooks', 'fb_notebook_sources', 'fb_notebook_messages', 'fb_notebook_notes', 'fb_notebook_usage'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy notebook_owner_read on public.%I for select to authenticated using (owner_id = (select auth.uid()))', t);
  end loop;
end;
$$;
-- Grant only service_role access so a valid Supabase login cannot bypass the
-- application invite gate or write unmetered notebook results via PostgREST.

create function public.fb_notebook_meter(p_owner uuid, p_kind text, p_limit integer)
returns table (allowed boolean) language sql set search_path = public as $$
  with charged as (
    insert into fb_notebook_usage as usage (owner_id, day, kind, call_count)
    values (p_owner, (now() at time zone 'UTC')::date, p_kind, 1)
    on conflict (owner_id, day, kind) do update set call_count = usage.call_count + 1
    where usage.call_count < p_limit returning 1
  ) select exists (select 1 from charged);
$$;

create function public.fb_notebook_put_source(p_owner uuid, p_notebook uuid, p_source jsonb)
returns setof public.fb_notebook_sources language plpgsql set search_path = public as $$
declare
  book fb_notebooks;
  source fb_notebook_sources;
begin
  select * into book from fb_notebooks where id = p_notebook and owner_id = p_owner for update;
  if not found then raise exception 'NOTEBOOK_NOT_FOUND'; end if;
  select * into source from fb_notebook_sources
    where notebook_id = p_notebook and owner_id = p_owner and url = p_source->>'url';
  if found then
    if source.status <> 'unavailable' or p_source->>'status' = 'unavailable' then
      return next source;
      return;
    end if;
    update fb_notebook_sources set title = p_source->>'title', status = p_source->>'status',
      content = p_source->>'content', excerpt = p_source->>'excerpt', gaps = p_source->'gaps',
      locations = coalesce(p_source->'locations', '[]'), version = version + 1, updated_at = now()
      where id = source.id and owner_id = p_owner returning * into source;
  else
    if book.source_count >= 12 then raise exception 'NOTEBOOK_SOURCE_LIMIT'; end if;
    insert into fb_notebook_sources (owner_id, notebook_id, url, title, status, content, excerpt, gaps, locations)
      values (p_owner, p_notebook, p_source->>'url', p_source->>'title', p_source->>'status',
        p_source->>'content', p_source->>'excerpt', p_source->'gaps', coalesce(p_source->'locations', '[]')) returning * into source;
    update fb_notebooks set source_count = source_count + 1 where id = p_notebook and owner_id = p_owner;
  end if;
  update fb_notebooks set updated_at = now(), selected_source_ids = case
    when source.status <> 'unavailable' and not (source.id = any(selected_source_ids))
    then array_append(selected_source_ids, source.id) else selected_source_ids end
    where id = p_notebook and owner_id = p_owner;
  return next source;
end;
$$;

create function public.fb_notebook_patch(p_owner uuid, p_notebook uuid, p_patch jsonb)
returns setof public.fb_notebooks language plpgsql set search_path = public as $$
declare selected uuid[];
begin
  perform 1 from fb_notebooks where id = p_notebook and owner_id = p_owner for update;
  if not found then raise exception 'NOTEBOOK_NOT_FOUND'; end if;
  if p_patch ? 'selected_source_ids' then
    selected := array(select jsonb_array_elements_text(p_patch->'selected_source_ids')::uuid);
    if cardinality(selected) <> (select count(*) from fb_notebook_sources
      where notebook_id = p_notebook and owner_id = p_owner and id = any(selected) and status <> 'unavailable') then
      raise exception 'NOTEBOOK_INVALID_SOURCES';
    end if;
  end if;
  return query update fb_notebooks set title = coalesce(p_patch->>'title', title),
    status = coalesce(p_patch->>'status', status), selected_source_ids = coalesce(selected, selected_source_ids),
    updated_at = now() where id = p_notebook and owner_id = p_owner returning *;
end;
$$;

-- Lock ordering for chat and removals is global generation lock, notebook row,
-- then the ledger. A challenged/expired attempt cannot publish a late result.
create function public.fb_notebook_begin_chat(
  p_owner uuid, p_notebook uuid, p_request text, p_query text, p_sources uuid[], p_evidence jsonb
) returns setof public.fb_notebook_messages language plpgsql set search_path = public as $$
declare
  msg fb_notebook_messages;
  expired fb_notebook_messages;
  attempt uuid := gen_random_uuid();
  reservation uuid;
begin
  perform pg_advisory_xact_lock(260026);
  perform 1 from fb_notebooks where id = p_notebook and owner_id = p_owner for update;
  if not found then raise exception 'NOTEBOOK_NOT_FOUND'; end if;
  select * into msg from fb_notebook_messages where notebook_id = p_notebook and owner_id = p_owner and request_id = p_request;
  if found and (msg.query <> p_query or msg.source_ids <> p_sources) then raise exception 'NOTEBOOK_REQUEST_CONFLICT'; end if;
  if msg.status = 'completed' then return next msg; return; end if;
  perform set_config('request.jwt.claim.sub', p_owner::text, true);
  for expired in select * from fb_notebook_messages where owner_id = p_owner and status = 'streaming' and lease_until <= now() loop
    perform public.release_credits(expired.reservation_id, '{"reason":"notebook_expired"}'::jsonb);
    update fb_notebook_messages set status = 'failed', lease_until = null where id = expired.id and owner_id = p_owner;
  end loop;
  if exists (select 1 from fb_notebook_messages where owner_id = p_owner and status = 'streaming')
    or (select count(*) from fb_notebook_messages where status = 'streaming' and lease_until > now()) >= 2 then
    raise exception 'NOTEBOOK_BUSY';
  end if;
  if cardinality(p_sources) <> (select count(*) from fb_notebook_sources where notebook_id = p_notebook
      and owner_id = p_owner and id = any(p_sources) and status <> 'unavailable' and content <> '')
    or exists (select 1 from jsonb_array_elements(p_evidence) as e where not exists (
      select 1 from fb_notebook_sources s where s.owner_id = p_owner and s.notebook_id = p_notebook
        and s.id = (e->>'source_id')::uuid and s.version = (e->>'source_version')::int)) then
    raise exception 'NOTEBOOK_INVALID_SOURCES';
  end if;
  select reservation_id into reservation from public.reserve_credits('notebook:' || attempt, 1, '{"kind":"notebook"}'::jsonb);
  if msg.id is null then
    insert into fb_notebook_messages (owner_id, notebook_id, role, content, status)
      values (p_owner, p_notebook, 'user', p_query, 'completed');
    insert into fb_notebook_messages (owner_id, notebook_id, role, status, request_id, query, source_ids,
      evidence, model, attempt_id, lease_until, reservation_id, created_at)
      values (p_owner, p_notebook, 'assistant', 'streaming', p_request, p_query, p_sources,
        p_evidence, 'deepseek-flash', attempt, now() + interval '150 seconds', reservation, clock_timestamp()) returning * into msg;
  else
    update fb_notebook_messages set status = 'streaming', evidence = p_evidence, attempt_id = attempt,
      lease_until = now() + interval '150 seconds', reservation_id = reservation
      where id = msg.id and owner_id = p_owner returning * into msg;
  end if;
  update fb_notebooks set updated_at = now() where id = p_notebook and owner_id = p_owner;
  return next msg;
end;
$$;

create function public.fb_notebook_finish_chat(p_owner uuid, p_notebook uuid, p_attempt uuid,
  p_status text, p_content text, p_citations jsonb)
returns setof public.fb_notebook_messages language plpgsql set search_path = public as $$
declare
  msg fb_notebook_messages;
  charged integer;
begin
  perform pg_advisory_xact_lock(260026);
  perform 1 from fb_notebooks where id = p_notebook and owner_id = p_owner for update;
  select * into msg from fb_notebook_messages where owner_id = p_owner and notebook_id = p_notebook
    and attempt_id = p_attempt for update;
  if not found then raise exception 'NOTEBOOK_REQUEST_CONFLICT'; end if;
  if msg.status <> 'streaming' then return next msg; return; end if;
  perform set_config('request.jwt.claim.sub', p_owner::text, true);
  if p_status = 'completed' and msg.lease_until > now() then
    select charged_amount into charged from public.settle_credits(msg.reservation_id, 1, '{"kind":"notebook"}'::jsonb);
    if charged is distinct from 1 then
      p_status := 'failed';
      p_content := '';
      p_citations := '[]';
    end if;
  else
    if p_status = 'completed' then p_status := 'failed'; end if;
    perform public.release_credits(msg.reservation_id, jsonb_build_object('reason', p_status));
    p_content := '';
    p_citations := '[]';
  end if;
  return query update fb_notebook_messages set status = p_status, content = p_content, citations = p_citations,
    lease_until = null where id = msg.id and owner_id = p_owner returning *;
end;
$$;

create function public.fb_notebook_remove(p_owner uuid, p_notebook uuid, p_source uuid)
returns void language plpgsql set search_path = public as $$
declare expired fb_notebook_messages;
begin
  perform pg_advisory_xact_lock(260026);
  perform 1 from fb_notebooks where id = p_notebook and owner_id = p_owner for update;
  if not found then raise exception 'NOTEBOOK_NOT_FOUND'; end if;
  if exists (select 1 from fb_notebook_messages where owner_id = p_owner and notebook_id = p_notebook
    and status = 'streaming' and lease_until > now()) then raise exception 'NOTEBOOK_BUSY'; end if;
  perform set_config('request.jwt.claim.sub', p_owner::text, true);
  for expired in select * from fb_notebook_messages where owner_id = p_owner and notebook_id = p_notebook and status = 'streaming' loop
    perform public.release_credits(expired.reservation_id, '{"reason":"notebook_expired"}'::jsonb);
    update fb_notebook_messages set status = 'failed', lease_until = null where id = expired.id and owner_id = p_owner;
  end loop;
  if p_source is null then
    delete from fb_notebooks where owner_id = p_owner and id = p_notebook;
    return;
  end if;
  delete from fb_notebook_sources where owner_id = p_owner and notebook_id = p_notebook and id = p_source;
  if not found then raise exception 'NOTEBOOK_SOURCE_NOT_FOUND'; end if;
  update fb_notebooks set source_count = source_count - 1, updated_at = now(),
    selected_source_ids = array_remove(selected_source_ids, p_source) where owner_id = p_owner and id = p_notebook;
  update fb_notebook_messages m set citations = (select coalesce(jsonb_agg(case when c->>'source_id' = p_source::text
    then c - 'quote' - 'locator' else c end order by ord), '[]') from jsonb_array_elements(m.citations) with ordinality as refs(c, ord)),
    evidence = (select coalesce(jsonb_agg(e), '[]') from jsonb_array_elements(m.evidence) as e where e->>'source_id' <> p_source::text)
    where m.owner_id = p_owner and m.notebook_id = p_notebook and p_source = any(m.source_ids);
  update fb_notebook_notes n set citations = m.citations from fb_notebook_messages m
    where n.message_id = m.id and n.owner_id = p_owner and n.notebook_id = p_notebook and p_source = any(m.source_ids);
end;
$$;

create function public.fb_notebook_save_note(p_owner uuid, p_notebook uuid, p_message uuid)
returns setof public.fb_notebook_notes language plpgsql set search_path = public as $$
declare msg fb_notebook_messages;
begin
  perform 1 from fb_notebooks where id = p_notebook and owner_id = p_owner for update;
  if not found then raise exception 'NOTEBOOK_NOT_FOUND'; end if;
  select * into msg from fb_notebook_messages where id = p_message and notebook_id = p_notebook and owner_id = p_owner
    and role = 'assistant' and status = 'completed';
  if not found then raise exception 'NOTEBOOK_MESSAGE_NOT_FOUND'; end if;
  insert into fb_notebook_notes (owner_id, notebook_id, message_id, title, content, citations)
    values (p_owner, p_notebook, p_message, left(msg.query, 160), msg.content, msg.citations)
    on conflict (message_id) do nothing;
  return query select * from fb_notebook_notes where message_id = p_message and notebook_id = p_notebook and owner_id = p_owner;
end;
$$;

do $$
declare f regprocedure;
begin
  foreach f in array array[
    'public.fb_notebook_meter(uuid,text,integer)'::regprocedure,
    'public.fb_notebook_put_source(uuid,uuid,jsonb)'::regprocedure,
    'public.fb_notebook_patch(uuid,uuid,jsonb)'::regprocedure,
    'public.fb_notebook_begin_chat(uuid,uuid,text,text,uuid[],jsonb)'::regprocedure,
    'public.fb_notebook_finish_chat(uuid,uuid,uuid,text,text,jsonb)'::regprocedure,
    'public.fb_notebook_remove(uuid,uuid,uuid)'::regprocedure,
    'public.fb_notebook_save_note(uuid,uuid,uuid)'::regprocedure
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- PostgreSQL invokes the existing ledger functions under the service role.
grant execute on function public.reserve_credits(text, integer, jsonb),
  public.settle_credits(uuid, integer, jsonb), public.release_credits(uuid, jsonb) to service_role;
