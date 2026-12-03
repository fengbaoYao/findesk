-- Public notebook: notes as sources (kind column) and shared Studio artifacts.
-- Migration 0031 — additive only.

-- 1. Sources get a kind column so notes/paste/file/youtube can coexist with web sources.
alter table public.fb_public_notebook_sources
  add column if not exists kind text not null default 'web'
    check (kind in ('web', 'paste', 'file', 'youtube', 'note')),
  add column if not exists guide jsonb,
  add column if not exists created_by_session uuid;

-- 2. Shared Studio artifacts: deduplicated per (turn_id, format), visible to all visitors.
create table if not exists public.fb_public_notebook_artifacts (
  id uuid primary key default gen_random_uuid(),
  turn_id uuid references public.fb_public_notebook_rounds(id) on delete set null,
  format text not null check (format in (
    'brief', 'outline', 'cards', 'quiz', 'slides', 'report', 'map', 'infographic'
  )),
  title text not null check (char_length(title) <= 300),
  content jsonb not null,
  created_by_session uuid,
  created_at timestamptz not null default now(),
  unique (turn_id, format)
);

create index if not exists fb_public_notebook_artifacts_turn_idx
  on public.fb_public_notebook_artifacts (turn_id, created_at) where turn_id is not null;

-- 3. Notes CRUD: notes are sources with kind='note'; created_by_session tracks ownership.
create or replace function public.fb_public_notebook_create_note(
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
    (new_id, 'note://' || new_id, p_title, 'ready', p_content,
     left(p_content, 400), '[]'::jsonb, 'note', p_session)
  returning *;
end;
$$;


create or replace function public.fb_public_notebook_update_note(
  p_id uuid,
  p_title text default null,
  p_content text default null
) returns setof public.fb_public_notebook_sources language plpgsql set search_path = public as $$
begin
  perform 1 from fb_public_notebook for update;
  return query update public.fb_public_notebook_sources
    set title = coalesce(p_title, title),
        content = coalesce(p_content, content),
        excerpt = case when p_content is not null then left(p_content, 400) else excerpt end,
        updated_at = now()
    where id = p_id and kind = 'note'
    returning *;
end;
$$;

create or replace function public.fb_public_notebook_delete_note(p_id uuid)
returns void language plpgsql set search_path = public as $$
begin
  perform 1 from fb_public_notebook for update;
  delete from public.fb_public_notebook_sources where id = p_id and kind = 'note';
end;
$$;

-- 4. Artifact CRUD: save derived output, list all artifacts.
create or replace function public.fb_public_notebook_save_artifact(
  p_turn_id uuid,
  p_format text,
  p_title text,
  p_content jsonb,
  p_session uuid default null
) returns setof public.fb_public_notebook_artifacts language plpgsql set search_path = public as $$
begin
  return query insert into public.fb_public_notebook_artifacts
    (turn_id, format, title, content, created_by_session)
  values (p_turn_id, p_format, p_title, p_content, p_session)
  on conflict (turn_id, format) do update set
    title = excluded.title,
    content = excluded.content
  returning *;
end;
$$;

create or replace function public.fb_public_notebook_list_artifacts()
returns table (id uuid, turn_id uuid, format text, title text, content jsonb, created_at timestamptz)
language sql stable set search_path = public as $$
  select id, turn_id, format, title, content, created_at
  from public.fb_public_notebook_artifacts
  order by created_at desc;
$$;

-- 5. Usage metering for artifact generation (separate from chat/fetch).
alter table public.fb_public_notebook_usage
  drop constraint if exists fb_public_notebook_usage_kind_check,
  add constraint fb_public_notebook_usage_kind_check
    check (kind in ('fetch', 'chat', 'search', 'plan', 'generate', 'import'));

-- 6. Grants: service_role needs access to new tables + functions.
alter table public.fb_public_notebook_artifacts enable row level security;
revoke all on public.fb_public_notebook_artifacts from public, anon, authenticated;
grant select, insert, update, delete on public.fb_public_notebook_artifacts to service_role;
grant select, insert, update, delete on public.fb_public_notebook_sources to service_role;

do $$
declare routine regprocedure;
begin
  foreach routine in array array[
    'public.fb_public_notebook_create_note(text,text,uuid)'::regprocedure,
    'public.fb_public_notebook_update_note(uuid,text,text)'::regprocedure,
    'public.fb_public_notebook_delete_note(uuid)'::regprocedure,
    'public.fb_public_notebook_save_artifact(uuid,text,text,jsonb,uuid)'::regprocedure,
    'public.fb_public_notebook_list_artifacts()'::regprocedure
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', routine);
    execute format('grant execute on function %s to service_role', routine);
  end loop;
end;
$$;
