-- Extend the standalone public schema introduced by 0028.
alter table public.fb_public_notebook_usage
  drop constraint fb_public_notebook_usage_kind_check,
  add constraint fb_public_notebook_usage_kind_check check (kind in ('fetch', 'chat', 'search', 'plan'));

create table public.fb_public_notebook_suggestions (
  id uuid primary key default gen_random_uuid(),
  url text not null unique check (octet_length(url) between 1 and 2048),
  title text check (char_length(title) <= 300),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);
create index fb_public_notebook_suggestions_pending_idx
  on public.fb_public_notebook_suggestions (created_at, id) where status = 'pending';

create function public.fb_public_notebook_submit_suggestions(p_items jsonb)
returns table (submitted integer) language plpgsql set search_path = public as $$
begin
  -- Serialize queue admission with moderation and canonical source writes.
  perform 1 from fb_public_notebook for update;
  insert into fb_public_notebook_suggestions (url, title)
  select item->>'url', item->>'title' from jsonb_array_elements(p_items) as item
  where not exists (
    select 1 from fb_public_notebook_sources s
    where s.url = item->>'url' and s.status in ('ready', 'partial') and s.content <> ''
  )
  on conflict (url) do nothing;
  get diagnostics submitted = row_count;
  if submitted > 0 and (select count(*) from fb_public_notebook_suggestions where status = 'pending') > 50 then
    raise exception 'PUBLIC_NOTEBOOK_SUGGESTION_LIMIT';
  end if;
  return next;
end;
$$;

create function public.fb_public_notebook_moderate_suggestion(p_id uuid, p_status text, p_source jsonb)
returns table (status text) language plpgsql set search_path = public as $$
declare
  suggestion fb_public_notebook_suggestions;
  source fb_public_notebook_sources;
begin
  perform 1 from fb_public_notebook for update;
  select * into suggestion from fb_public_notebook_suggestions where id = p_id;
  if not found then raise exception 'PUBLIC_NOTEBOOK_SUGGESTION_NOT_FOUND'; end if;
  if p_status is null or p_status not in ('approved', 'rejected') then
    raise exception 'PUBLIC_NOTEBOOK_SUGGESTION_CONFLICT';
  end if;
  if suggestion.status = p_status then
    return query select suggestion.status;
    return;
  end if;
  if suggestion.status <> 'pending' then raise exception 'PUBLIC_NOTEBOOK_SUGGESTION_CONFLICT'; end if;

  if p_status = 'approved' then
    select * into source from fb_public_notebook_put_sources(jsonb_build_array(p_source));
    if source.url is distinct from suggestion.url or source.status not in ('ready', 'partial')
      or coalesce(source.content, '') = '' then
      raise exception 'PUBLIC_NOTEBOOK_SUGGESTION_FETCH_FAILED';
    end if;
  end if;
  return query update fb_public_notebook_suggestions as s set status = p_status
    where s.id = p_id returning s.status;
end;
$$;

alter table public.fb_public_notebook_suggestions enable row level security;
revoke all on public.fb_public_notebook_suggestions from public, anon, authenticated;
grant select, insert, update, delete on public.fb_public_notebook_suggestions to service_role;
revoke all on function public.fb_public_notebook_submit_suggestions(jsonb),
  public.fb_public_notebook_moderate_suggestion(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.fb_public_notebook_submit_suggestions(jsonb),
  public.fb_public_notebook_moderate_suggestion(uuid, text, jsonb) to service_role;
