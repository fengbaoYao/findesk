-- Personal-Agent knowledge base and morning/evening digest schedule.
alter table public.fb_bots add column if not exists morning_digest_hour text not null default '08:30';
alter table public.fb_bots add column if not exists last_morning_digest_date text;

create table if not exists public.fb_knowledge_items (
  id text primary key,
  owner_id text not null,
  bot_id text,
  title text not null,
  kind text not null,
  symbol text,
  tags_json text not null default '[]',
  summary text not null default '',
  content text not null,
  structured_json text,
  source_refs_json text not null default '[]',
  origin_url text,
  created_at text not null,
  updated_at text not null
);

create index if not exists fb_knowledge_owner_updated on public.fb_knowledge_items(owner_id, updated_at);
create index if not exists fb_knowledge_owner_symbol on public.fb_knowledge_items(owner_id, symbol);

create table if not exists public.fb_knowledge_index (
  owner_id text not null,
  item_id text not null,
  term text not null,
  primary key (owner_id, item_id, term)
);

create index if not exists fb_knowledge_index_term on public.fb_knowledge_index(owner_id, term);

alter table public.fb_knowledge_items enable row level security;
drop policy if exists fb_knowledge_items_owner_all on public.fb_knowledge_items;
create policy fb_knowledge_items_owner_all on public.fb_knowledge_items
  for all using (owner_id = auth.uid()::text) with check (owner_id = auth.uid()::text);
grant select, insert, update, delete on public.fb_knowledge_items to authenticated;

alter table public.fb_knowledge_index enable row level security;
drop policy if exists fb_knowledge_index_owner_all on public.fb_knowledge_index;
create policy fb_knowledge_index_owner_all on public.fb_knowledge_index
  for all using (owner_id = auth.uid()::text) with check (owner_id = auth.uid()::text);
grant select, insert, update, delete on public.fb_knowledge_index to authenticated;
