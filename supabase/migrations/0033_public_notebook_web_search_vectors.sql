-- Public notebook: web search origin metadata, local chunk vector index, and turn search tracking.
-- Migration 0033 — additive and idempotent.

-- 1. Distinguish persistent local data vs web-searched sources, plus rich source metadata.
alter table public.fb_public_notebook_sources
  add column if not exists origin text not null default 'local'
    check (origin in ('local', 'web')),
  add column if not exists site_name text,
  add column if not exists site_icon text,
  add column if not exists published_at text,
  add column if not exists rerank_score double precision;

-- 2. Local chunk & sparse vector store to cache web content and reduce LLM input tokens.
create table if not exists public.fb_public_notebook_chunks (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.fb_public_notebook_sources(id) on delete cascade,
  source_version integer not null,
  chunk_index integer not null,
  locator text not null,
  content text not null,
  char_start integer not null,
  char_end integer not null,
  tokens jsonb not null,
  norm double precision not null default 1.0,
  created_at timestamptz not null default now(),
  unique (source_id, source_version, chunk_index)
);

create index if not exists fb_public_notebook_chunks_source_idx
  on public.fb_public_notebook_chunks (source_id, source_version, chunk_index);

-- 3. Track split search intents, search source IDs, and estimated tokens saved per round.
alter table public.fb_public_notebook_rounds
  add column if not exists search_queries jsonb not null default '[]',
  add column if not exists search_source_ids uuid[] not null default '{}',
  add column if not exists token_saved integer not null default 0;

-- 4. Upsert web-searched sources without the 12-source cap; preserve origin='local' if already promoted.
create or replace function public.fb_public_notebook_upsert_web_sources(p_sources jsonb)
returns setof public.fb_public_notebook_sources language plpgsql set search_path = public as $$
declare
  item jsonb;
  source fb_public_notebook_sources;
begin
  perform 1 from fb_public_notebook for update;
  for item in select value from jsonb_array_elements(p_sources) loop
    select * into source from fb_public_notebook_sources where url = item->>'url';
    if found then
      if source.status = 'unavailable' or source.content = '' then
        update public.fb_public_notebook_sources s set
          title = coalesce(nullif(item->>'title', ''), s.title),
          status = item->>'status',
          content = item->>'content',
          excerpt = item->>'excerpt',
          gaps = coalesce(item->'gaps', '[]'),
          locations = coalesce(item->'locations', '[]'),
          site_name = coalesce(nullif(item->>'site_name', ''), s.site_name),
          site_icon = coalesce(nullif(item->>'site_icon', ''), s.site_icon),
          published_at = coalesce(nullif(item->>'published_at', ''), s.published_at),
          rerank_score = coalesce((item->>'rerank_score')::double precision, s.rerank_score),
          version = s.version + 1,
          updated_at = now()
        where s.id = source.id
        returning * into source;
      else
        -- Refresh search metadata if newly available without bumping content version.
        update public.fb_public_notebook_sources s set
          site_name = coalesce(nullif(item->>'site_name', ''), s.site_name),
          site_icon = coalesce(nullif(item->>'site_icon', ''), s.site_icon),
          published_at = coalesce(nullif(item->>'published_at', ''), s.published_at),
          rerank_score = coalesce((item->>'rerank_score')::double precision, s.rerank_score)
        where s.id = source.id
        returning * into source;
      end if;
    else
      insert into public.fb_public_notebook_sources
        (url, title, status, content, excerpt, gaps, locations, kind, origin, site_name, site_icon, published_at, rerank_score)
      values (
        item->>'url',
        item->>'title',
        item->>'status',
        item->>'content',
        item->>'excerpt',
        coalesce(item->'gaps', '[]'),
        coalesce(item->'locations', '[]'),
        'web',
        'web',
        nullif(item->>'site_name', ''),
        nullif(item->>'site_icon', ''),
        nullif(item->>'published_at', ''),
        (item->>'rerank_score')::double precision
      )
      returning * into source;
    end if;
    return next source;
  end loop;
  update fb_public_notebook set updated_at = now();
end;
$$;

-- 5. Promote a web source into persistent local data.
create or replace function public.fb_public_notebook_promote_source(p_source uuid)
returns setof public.fb_public_notebook_sources language plpgsql set search_path = public as $$
begin
  perform 1 from fb_public_notebook for update;
  return query update public.fb_public_notebook_sources
    set origin = 'local', updated_at = now()
    where id = p_source
    returning *;
  if not found then raise exception 'NOTEBOOK_SOURCE_NOT_FOUND'; end if;
end;
$$;

-- 6. Save and fetch chunk vectors for a source version.
create or replace function public.fb_public_notebook_save_chunks(
  p_source uuid,
  p_version integer,
  p_chunks jsonb
) returns void language plpgsql set search_path = public as $$
begin
  delete from public.fb_public_notebook_chunks
    where source_id = p_source and source_version <> p_version;
  insert into public.fb_public_notebook_chunks
    (source_id, source_version, chunk_index, locator, content, char_start, char_end, tokens, norm)
  select
    p_source,
    p_version,
    (item->>'chunk_index')::integer,
    item->>'locator',
    item->>'content',
    (item->>'char_start')::integer,
    (item->>'char_end')::integer,
    item->'tokens',
    coalesce((item->>'norm')::double precision, 1.0)
  from jsonb_array_elements(p_chunks) as item
  on conflict (source_id, source_version, chunk_index) do update set
    locator = excluded.locator,
    content = excluded.content,
    char_start = excluded.char_start,
    char_end = excluded.char_end,
    tokens = excluded.tokens,
    norm = excluded.norm;
end;
$$;

create or replace function public.fb_public_notebook_get_chunks(p_sources uuid[] default null)
returns table (
  source_id uuid,
  source_version integer,
  chunk_index integer,
  locator text,
  content text,
  char_start integer,
  char_end integer,
  tokens jsonb,
  norm double precision
) language sql stable set search_path = public as $$
  select c.source_id, c.source_version, c.chunk_index, c.locator, c.content,
         c.char_start, c.char_end, c.tokens, c.norm
  from public.fb_public_notebook_chunks c
  join public.fb_public_notebook_sources s on s.id = c.source_id and s.version = c.source_version
  where s.status in ('ready', 'partial') and s.content <> ''
    and (p_sources is null or c.source_id = any(p_sources))
  order by c.source_id, c.chunk_index;
$$;

-- 7. Update detail() to include vector chunk stats and round search metadata.
create or replace function public.fb_public_notebook_detail()
returns table (notebook jsonb, sources jsonb, rounds jsonb)
language sql stable set search_path = public as $$
  select to_jsonb(b) || jsonb_build_object(
      'status', 'active',
      'source_count', (select count(*) from fb_public_notebook_sources where origin = 'local'),
      'vector_chunk_count', (select count(*) from fb_public_notebook_chunks),
      'selected_source_ids', coalesce((select jsonb_agg(id order by id)
        from fb_public_notebook_sources where origin = 'local' and status <> 'unavailable' and content <> ''), '[]')),
    coalesce((select jsonb_agg(to_jsonb(s) - 'content' - 'locations' order by s.created_at, s.id)
      from fb_public_notebook_sources s), '[]'),
    coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at, r.id) from (
      select id, question_id, role, query, content, citations, status, created_at, lease_until,
             search_queries, search_source_ids, token_saved
      from fb_public_notebook_rounds
    ) r), '[]')
  from fb_public_notebook b;
$$;

-- 8. Update put_sources and put_file_source so only local sources count toward the local cap (raised to 50).
create or replace function public.fb_public_notebook_put_sources(p_sources jsonb)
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
      if source.origin <> 'local' then
        update fb_public_notebook_sources set origin = 'local', updated_at = now()
        where id = source.id returning * into source;
      end if;
    else
      if not exists (select 1 from fb_public_notebook_sources where url = item->>'url')
        and (select count(*) from fb_public_notebook_sources where origin = 'local') >= 50 then
        raise exception 'NOTEBOOK_SOURCE_LIMIT';
      end if;
      insert into fb_public_notebook_sources as s (url, title, status, content, excerpt, gaps, locations, origin)
      values (item->>'url', item->>'title', item->>'status', item->>'content', item->>'excerpt',
        item->'gaps', coalesce(item->'locations', '[]'), 'local')
      on conflict (url) do update set title = excluded.title, status = excluded.status,
        content = excluded.content, excerpt = excluded.excerpt, gaps = excluded.gaps,
        locations = excluded.locations, origin = 'local', version = s.version + 1, updated_at = now()
      where s.status = 'unavailable' or s.origin = 'web'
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

-- 9. Extended begin_chat storing search metadata while preserving existing 6-arg overload.
create or replace function public.fb_public_notebook_begin_chat(
  p_request text, p_query text, p_sources uuid[], p_evidence jsonb, p_limit integer,
  p_explicit boolean, p_search_queries jsonb, p_search_source_ids uuid[], p_token_saved integer
) returns setof public.fb_public_notebook_rounds language plpgsql set search_path = public as $$
declare
  turn fb_public_notebook_rounds;
  canonical_sources uuid[];
begin
  perform 1 from fb_public_notebook for update;
  select array(select distinct id from unnest(p_sources) as ids(id) where id is not null order by id)
    into canonical_sources;
  if p_explicit and (p_sources is null or cardinality(p_sources) = 0
      or cardinality(p_sources) <> cardinality(canonical_sources)) then
    raise exception 'NOTEBOOK_INVALID_SOURCES';
  end if;

  select * into turn from fb_public_notebook_rounds where request_id = p_request;
  if found then
    if turn.query <> p_query or (p_explicit and canonical_sources <> array(
        select distinct id from unnest(turn.source_ids) as ids(id) order by id
    )) then raise exception 'NOTEBOOK_REQUEST_CONFLICT'; end if;
    if turn.status = 'completed' then return next turn; return; end if;
  end if;
  if exists (select 1 from fb_public_notebook_rounds where status = 'streaming' and lease_until > now()) then
    raise exception 'NOTEBOOK_BUSY';
  end if;
  if p_sources is null or cardinality(p_sources) = 0 or cardinality(p_sources) <> (
    select count(*) from fb_public_notebook_sources where id = any(p_sources)
      and status in ('ready', 'partial') and content <> ''
  ) or exists (select 1 from jsonb_array_elements(p_evidence) as e where not exists (
    select 1 from fb_public_notebook_sources s where s.id = (e->>'source_id')::uuid
      and s.version = (e->>'source_version')::integer and s.id = any(p_sources)
  )) then raise exception 'NOTEBOOK_INVALID_SOURCES'; end if;
  if not (select allowed from fb_public_notebook_meter('chat', p_limit)) then
    raise exception 'PUBLIC_NOTEBOOK_CHAT_LIMIT';
  end if;
  update fb_public_notebook_rounds set status = 'failed', lease_until = null
    where status = 'streaming' and lease_until <= now();
  return query insert into fb_public_notebook_rounds
      (request_id, query, source_ids, lease_until, search_queries, search_source_ids, token_saved)
    values (
      p_request, p_query, canonical_sources, now() + interval '150 seconds',
      coalesce(p_search_queries, '[]'), coalesce(p_search_source_ids, '{}'), coalesce(p_token_saved, 0)
    )
    on conflict (request_id) do update set status = 'streaming',
      source_ids = case when p_explicit then fb_public_notebook_rounds.source_ids else excluded.source_ids end,
      search_queries = excluded.search_queries,
      search_source_ids = excluded.search_source_ids,
      token_saved = excluded.token_saved,
      attempt_id = gen_random_uuid(), lease_until = excluded.lease_until
    returning *;
end;
$$;

create or replace function public.fb_public_notebook_begin_chat(
  p_request text, p_query text, p_sources uuid[], p_evidence jsonb, p_limit integer,
  p_explicit boolean
) returns setof public.fb_public_notebook_rounds language sql set search_path = public as $$
  select * from fb_public_notebook_begin_chat(
    p_request, p_query, p_sources, p_evidence, p_limit, p_explicit, '[]'::jsonb, '{}'::uuid[], 0
  );
$$;

-- 10. Grants for new table & functions.
alter table public.fb_public_notebook_chunks enable row level security;
revoke all on public.fb_public_notebook_chunks from public, anon, authenticated;
grant select, insert, update, delete on public.fb_public_notebook_chunks to service_role;

do $$
declare routine regprocedure;
begin
  foreach routine in array array[
    'public.fb_public_notebook_upsert_web_sources(jsonb)'::regprocedure,
    'public.fb_public_notebook_promote_source(uuid)'::regprocedure,
    'public.fb_public_notebook_save_chunks(uuid,integer,jsonb)'::regprocedure,
    'public.fb_public_notebook_get_chunks(uuid[])'::regprocedure,
    'public.fb_public_notebook_begin_chat(text,text,uuid[],jsonb,integer,boolean,jsonb,uuid[],integer)'::regprocedure
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', routine);
    execute format('grant execute on function %s to service_role', routine);
  end loop;
end;
$$;
