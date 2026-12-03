-- Public notebook storage starts empty and is independent of private notebook rows.
create table public.fb_public_notebook (
  id uuid primary key default '502a10f2-fc19-43fb-b24d-f85ef78395e3',
  title text not null default '公开笔记本',
  updated_at timestamptz not null default now(),
  check (id = '502a10f2-fc19-43fb-b24d-f85ef78395e3')
);
insert into public.fb_public_notebook default values;

create table public.fb_public_notebook_sources (
  id uuid primary key default gen_random_uuid(),
  url text not null unique,
  title text not null,
  status text not null check (status in ('ready', 'partial', 'unavailable')),
  content text not null check (char_length(content) <= 25000),
  excerpt text not null,
  gaps jsonb not null,
  locations jsonb not null default '[]',
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Each row owns both message IDs, so either ID can remove the entire turn.
create table public.fb_public_notebook_rounds (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null unique default gen_random_uuid(),
  role text generated always as ('assistant') stored,
  request_id text not null unique,
  query text not null,
  source_ids uuid[] not null,
  content text not null default '',
  citations jsonb not null default '[]',
  status text not null default 'streaming' check (status in ('streaming', 'completed', 'failed', 'cancelled')),
  attempt_id uuid not null unique default gen_random_uuid(),
  lease_until timestamptz,
  created_at timestamptz not null default now()
);

create table public.fb_public_notebook_usage (
  day date not null,
  kind text not null check (kind in ('fetch', 'chat')),
  call_count integer not null,
  primary key (day, kind)
);

create function public.fb_public_notebook_detail()
returns table (notebook jsonb, sources jsonb, rounds jsonb)
language sql stable set search_path = public as $$
  select to_jsonb(b) || jsonb_build_object(
      'status', 'active', 'source_count', (select count(*) from fb_public_notebook_sources),
      'selected_source_ids', coalesce((select jsonb_agg(id order by id)
        from fb_public_notebook_sources where status <> 'unavailable' and content <> ''), '[]')),
    coalesce((select jsonb_agg(to_jsonb(s) - 'content' - 'locations' order by s.created_at, s.id)
      from fb_public_notebook_sources s), '[]'),
    coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at, r.id) from (
      select id, question_id, role, query, content, citations, status, created_at, lease_until
      from fb_public_notebook_rounds
    ) r), '[]')
  from fb_public_notebook b;
$$;

create function public.fb_public_notebook_put_sources(p_sources jsonb)
returns setof public.fb_public_notebook_sources language plpgsql set search_path = public as $$
declare
  item jsonb;
  source fb_public_notebook_sources;
begin
  perform 1 from fb_public_notebook for update;
  for item in select value from jsonb_array_elements(p_sources) loop
    if item ? 'cached_id' then
      select * into source from fb_public_notebook_sources where id = (item->>'cached_id')::uuid;
      if not found then raise exception 'NOTEBOOK_SOURCE_NOT_FOUND'; end if;
    else
      if not exists (select 1 from fb_public_notebook_sources where url = item->>'url')
        and (select count(*) from fb_public_notebook_sources) >= 12 then
        raise exception 'NOTEBOOK_SOURCE_LIMIT';
      end if;
      insert into fb_public_notebook_sources as s (url, title, status, content, excerpt, gaps, locations)
      values (item->>'url', item->>'title', item->>'status', item->>'content', item->>'excerpt',
        item->'gaps', coalesce(item->'locations', '[]'))
      on conflict (url) do update set title = excluded.title, status = excluded.status,
        content = excluded.content, excerpt = excluded.excerpt, gaps = excluded.gaps,
        locations = excluded.locations, version = s.version + 1, updated_at = now()
      where s.status = 'unavailable'
      returning * into source;
      if not found then
        select * into source from fb_public_notebook_sources where url = item->>'url';
      end if;
    end if;
    return next source;
  end loop;
  update fb_public_notebook set updated_at = now();
end;
$$;

create function public.fb_public_notebook_meter(p_kind text, p_limit integer)
returns table (allowed boolean) language sql set search_path = public as $$
  with counted as (
    insert into fb_public_notebook_usage as u (day, kind, call_count)
    values ((now() at time zone 'UTC')::date, p_kind, 1)
    on conflict (day, kind) do update set call_count = u.call_count + 1
      where u.call_count < p_limit
    returning 1
  ) select exists (select 1 from counted);
$$;

create function public.fb_public_notebook_begin_chat(
  p_request text, p_query text, p_sources uuid[], p_evidence jsonb, p_limit integer
) returns setof public.fb_public_notebook_rounds language plpgsql set search_path = public as $$
declare
  turn fb_public_notebook_rounds;
begin
  perform 1 from fb_public_notebook for update;
  select * into turn from fb_public_notebook_rounds where request_id = p_request;
  if found and turn.query <> p_query then raise exception 'NOTEBOOK_REQUEST_CONFLICT'; end if;
  if turn.status = 'completed' then return next turn; return; end if;
  if exists (select 1 from fb_public_notebook_rounds where status = 'streaming' and lease_until > now()) then
    raise exception 'NOTEBOOK_BUSY';
  end if;
  if cardinality(p_sources) = 0 or cardinality(p_sources) <> (
    select count(*) from fb_public_notebook_sources where id = any(p_sources) and status <> 'unavailable' and content <> ''
  ) or exists (select 1 from jsonb_array_elements(p_evidence) as e where not exists (
    select 1 from fb_public_notebook_sources s where s.id = (e->>'source_id')::uuid
      and s.version = (e->>'source_version')::integer and s.id = any(p_sources)
  )) then raise exception 'NOTEBOOK_INVALID_SOURCES'; end if;
  if not (select allowed from fb_public_notebook_meter('chat', p_limit)) then
    raise exception 'PUBLIC_NOTEBOOK_CHAT_LIMIT';
  end if;
  update fb_public_notebook_rounds set status = 'failed', lease_until = null
    where status = 'streaming' and lease_until <= now();
  return query insert into fb_public_notebook_rounds (request_id, query, source_ids, lease_until)
    values (p_request, p_query, p_sources, now() + interval '150 seconds')
    on conflict (request_id) do update set status = 'streaming', source_ids = p_sources,
      attempt_id = gen_random_uuid(), lease_until = excluded.lease_until
    returning *;
end;
$$;

create function public.fb_public_notebook_finish_chat(p_attempt uuid, p_status text, p_content text, p_citations jsonb)
returns setof public.fb_public_notebook_rounds language plpgsql set search_path = public as $$
declare
  turn fb_public_notebook_rounds;
begin
  perform 1 from fb_public_notebook for update;
  select * into turn from fb_public_notebook_rounds where attempt_id = p_attempt;
  if not found then raise exception 'NOTEBOOK_REQUEST_CONFLICT'; end if;
  if turn.status <> 'streaming' then return next turn; return; end if;
  if turn.lease_until <= now() then p_status := 'failed'; end if;
  if p_status <> 'completed' then p_content := ''; p_citations := '[]'; end if;
  update fb_public_notebook set updated_at = now();
  return query update fb_public_notebook_rounds set status = p_status, content = p_content,
    citations = p_citations, lease_until = null where id = turn.id returning *;
end;
$$;

create function public.fb_public_notebook_remove_source(p_source uuid)
returns void language plpgsql set search_path = public as $$
begin
  perform 1 from fb_public_notebook for update;
  if exists (select 1 from fb_public_notebook_rounds where status = 'streaming' and lease_until > now()
      and p_source = any(source_ids)) then raise exception 'NOTEBOOK_BUSY'; end if;
  delete from fb_public_notebook_sources where id = p_source;
  if not found then raise exception 'NOTEBOOK_SOURCE_NOT_FOUND'; end if;
  update fb_public_notebook_rounds r set citations = (
    select coalesce(jsonb_agg(case when c->>'source_id' = p_source::text then c - 'quote' - 'locator'
      else c end order by ord), '[]') from jsonb_array_elements(r.citations) with ordinality as refs(c, ord)
  ) where p_source = any(r.source_ids);
  update fb_public_notebook set updated_at = now();
end;
$$;

create function public.fb_public_notebook_remove_round(p_message uuid)
returns void language plpgsql set search_path = public as $$
begin
  perform 1 from fb_public_notebook for update;
  delete from fb_public_notebook_rounds where id = p_message or question_id = p_message;
  if not found then raise exception 'NOTEBOOK_MESSAGE_NOT_FOUND'; end if;
  update fb_public_notebook set updated_at = now();
end;
$$;

alter table public.fb_public_notebook enable row level security;
alter table public.fb_public_notebook_sources enable row level security;
alter table public.fb_public_notebook_rounds enable row level security;
alter table public.fb_public_notebook_usage enable row level security;
revoke all on public.fb_public_notebook, public.fb_public_notebook_sources,
  public.fb_public_notebook_rounds, public.fb_public_notebook_usage from public, anon, authenticated;
grant select, insert, update, delete on public.fb_public_notebook, public.fb_public_notebook_sources,
  public.fb_public_notebook_rounds, public.fb_public_notebook_usage to service_role;

do $$
declare routine regprocedure;
begin
  foreach routine in array array[
    'public.fb_public_notebook_detail()'::regprocedure,
    'public.fb_public_notebook_put_sources(jsonb)'::regprocedure,
    'public.fb_public_notebook_meter(text,integer)'::regprocedure,
    'public.fb_public_notebook_begin_chat(text,text,uuid[],jsonb,integer)'::regprocedure,
    'public.fb_public_notebook_finish_chat(uuid,text,text,jsonb)'::regprocedure,
    'public.fb_public_notebook_remove_source(uuid)'::regprocedure,
    'public.fb_public_notebook_remove_round(uuid)'::regprocedure
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', routine);
    execute format('grant execute on function %s to service_role', routine);
  end loop;
end;
$$;
