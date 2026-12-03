-- Public notebook phase 2: file sources, source guides, usage summary.
-- Migration 0032 — additive only; all objects are idempotent.

-- 1. File imports become first-class sources with kind='file'. put_file_source
--    inserts a synthetic file:// URL so the unique(url) constraint is untouched.
create or replace function public.fb_public_notebook_put_file_source(
  p_title text,
  p_content text,
  p_session uuid default null
) returns setof public.fb_public_notebook_sources language plpgsql set search_path = public as $$
declare
  new_id uuid := gen_random_uuid();
begin
  perform 1 from fb_public_notebook for update;
  return query insert into public.fb_public_notebook_sources
    (id, url, title, status, content, excerpt, gaps, kind, created_by_session)
  values
    (new_id, 'file://' || new_id, p_title, 'ready', p_content,
     left(p_content, 400), '[]'::jsonb, 'file', p_session)
  returning *;
end;
$$;

-- 2. Cache a generated guide on the source row so later reads are free.
create or replace function public.fb_public_notebook_save_guide(
  p_source uuid,
  p_guide jsonb
) returns setof public.fb_public_notebook_sources language plpgsql set search_path = public as $$
begin
  perform 1 from fb_public_notebook for update;
  return query update public.fb_public_notebook_sources
    set guide = p_guide
    where id = p_source
    returning *;
end;
$$;

-- 3. Today's usage counters for the masthead indicator.
create or replace function public.fb_public_notebook_usage_today()
returns table (chat integer, "fetch" integer)
language sql stable set search_path = public as $$
  select
    coalesce((select call_count from fb_public_notebook_usage
      where day = (now() at time zone 'UTC')::date and kind = 'chat'), 0),
    coalesce((select call_count from fb_public_notebook_usage
      where day = (now() at time zone 'UTC')::date and kind = 'fetch'), 0);
$$;

-- 4. Grants for the new functions.
do $$
declare routine regprocedure;
begin
  foreach routine in array array[
    'public.fb_public_notebook_put_file_source(text,text,uuid)'::regprocedure,
    'public.fb_public_notebook_save_guide(uuid,jsonb)'::regprocedure,
    'public.fb_public_notebook_usage_today()'::regprocedure
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', routine);
    execute format('grant execute on function %s to service_role', routine);
  end loop;
end;
$$;
