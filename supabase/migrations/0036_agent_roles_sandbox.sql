-- Personal-Agent role presets, Aora Bot avatar configs, sandbox tasks and monitor auto-dispatch.
alter table public.fb_bots add column if not exists role_preset text not null default 'executor';
alter table public.fb_bots add column if not exists avatar_config_json text;

alter table public.fb_monitors add column if not exists auto_dispatch_agent integer not null default 0;
alter table public.fb_monitors add column if not exists target_bot_id text;

alter table public.fb_tasks add column if not exists execution_mode text not null default 'research';
