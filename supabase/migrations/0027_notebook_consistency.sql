-- A multi-source import succeeds or rolls back as a unit, even when two
-- requests compete for the last slots. Reuse the single-source upsert rules.
create function public.fb_notebook_put_sources(p_owner uuid, p_notebook uuid, p_sources jsonb)
returns setof public.fb_notebook_sources language plpgsql set search_path = public as $$
declare
  item jsonb;
  source fb_notebook_sources;
begin
  perform 1 from fb_notebooks where id = p_notebook and owner_id = p_owner for update;
  if not found then raise exception 'NOTEBOOK_NOT_FOUND'; end if;

  for item in select value from jsonb_array_elements(p_sources) loop
    if item ? 'cached_id' then
      select * into source from fb_notebook_sources
        where id = (item->>'cached_id')::uuid and notebook_id = p_notebook and owner_id = p_owner;
      if not found then raise exception 'NOTEBOOK_SOURCE_NOT_FOUND'; end if;
      return next source;
    else
      return query select * from public.fb_notebook_put_source(p_owner, p_notebook, item);
    end if;
  end loop;
end;
$$;

revoke all on function public.fb_notebook_put_sources(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.fb_notebook_put_sources(uuid, uuid, jsonb) to service_role;

-- The notebook, selected sources, messages and notes must come from the same
-- snapshot, including when a source is removed and its citations are redacted.
create function public.fb_notebook_detail(p_owner uuid, p_notebook uuid)
returns table (notebook jsonb, sources jsonb, messages jsonb, notes jsonb)
language sql stable set search_path = public as $$
  select to_jsonb(b),
    coalesce((select jsonb_agg(to_jsonb(s) - 'content' - 'locations' order by s.created_at, s.id)
      from fb_notebook_sources s where s.notebook_id = b.id and s.owner_id = b.owner_id), '[]'),
    coalesce((select jsonb_agg(to_jsonb(m) - 'evidence' order by m.created_at, m.id)
      from (select * from fb_notebook_messages where notebook_id = b.id and owner_id = b.owner_id
        order by created_at desc, id desc limit 200) m), '[]'),
    coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at desc, n.id desc)
      from (select * from fb_notebook_notes where notebook_id = b.id and owner_id = b.owner_id
        order by created_at desc, id desc limit 200) n), '[]')
  from fb_notebooks b where b.id = p_notebook and b.owner_id = p_owner;
$$;

revoke all on function public.fb_notebook_detail(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fb_notebook_detail(uuid, uuid) to service_role;
