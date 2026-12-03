-- Ensure every web search refreshes changed web source content instead of reusing stale text.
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
      if source.status = 'unavailable'
         or source.content = ''
         or (
           source.origin = 'web'
           and coalesce(item->>'content', '') <> ''
           and source.content is distinct from (item->>'content')
         ) then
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
        update public.fb_public_notebook_sources s set
          title = coalesce(nullif(item->>'title', ''), s.title),
          excerpt = coalesce(nullif(item->>'excerpt', ''), s.excerpt),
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
