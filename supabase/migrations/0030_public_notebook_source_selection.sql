-- A caller-selected scope and the source snapshot used to build evidence are distinct.
create function public.fb_public_notebook_begin_chat(
  p_request text, p_query text, p_sources uuid[], p_evidence jsonb, p_limit integer,
  p_explicit boolean
) returns setof public.fb_public_notebook_rounds language plpgsql set search_path = public as $$
declare
  turn fb_public_notebook_rounds;
  canonical_sources uuid[];
begin
  -- Source publishing, removal, and round writes share this lock.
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
  return query insert into fb_public_notebook_rounds (request_id, query, source_ids, lease_until)
    values (p_request, p_query, canonical_sources, now() + interval '150 seconds')
    on conflict (request_id) do update set status = 'streaming',
      source_ids = case when p_explicit then fb_public_notebook_rounds.source_ids else excluded.source_ids end,
      attempt_id = gen_random_uuid(), lease_until = excluded.lease_until
    returning *;
end;
$$;

-- Existing clients continue to use legacy all-source semantics.
create or replace function public.fb_public_notebook_begin_chat(
  p_request text, p_query text, p_sources uuid[], p_evidence jsonb, p_limit integer
) returns setof public.fb_public_notebook_rounds language sql set search_path = public as $$
  select * from fb_public_notebook_begin_chat(p_request, p_query, p_sources, p_evidence, p_limit, false);
$$;

revoke all on function public.fb_public_notebook_begin_chat(text,text,uuid[],jsonb,integer,boolean)
  from public, anon, authenticated;
grant execute on function public.fb_public_notebook_begin_chat(text,text,uuid[],jsonb,integer,boolean)
  to service_role;
