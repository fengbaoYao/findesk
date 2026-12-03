#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
umask 077
exec 9>.deploy.lock
flock 9

if [[ ! -f .env ]]; then
    docker run --rm -i python:3.12-slim python - >.env.tmp <<'PY'
from base64 import urlsafe_b64encode
import hashlib
import hmac
import secrets

secret = secrets.token_hex(32)
segments = b'.'.join(urlsafe_b64encode(segment).rstrip(b'=') for segment in (
    b'{"alg":"HS256","typ":"JWT"}', b'{"role":"service_role"}',
))
signature = urlsafe_b64encode(hmac.digest(secret.encode(), segments, hashlib.sha256)).rstrip(b'=')
print('NOTEBOOK_DB_PASSWORD=' + secrets.token_hex(32))
print('NOTEBOOK_JWT_SECRET=' + secret)
print('NOTEBOOK_POSTGREST_TOKEN=' + (segments + b'.' + signature).decode())
PY
    mv .env.tmp .env
fi
if [[ ! -f runtime.env ]]; then
    echo 'Create a restricted runtime.env from server-side configuration first.' >&2
    exit 1
fi

compose=(docker compose -p findesk-public-notebook)
"${compose[@]}" up -d --wait db
{
    cat <<'SQL'
\set ON_ERROR_STOP on
begin;
select pg_advisory_xact_lock(28018104);
select to_regclass('public.fb_public_notebook') is null as needs_migration \gset
\if :needs_migration
\getenv password POSTGRES_PASSWORD
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator login noinherit password :'password';
grant anon, service_role to authenticator;
SQL
    cat ../../supabase/migrations/0028_public_notebook.sql
    printf '%s\n' '\endif'
    cat <<'SQL'
select to_regclass('public.fb_public_notebook_suggestions') is null as needs_suggestions \gset
\if :needs_suggestions
SQL
    cat ../../supabase/migrations/0029_public_notebook_suggestions.sql
    printf '%s\n' '\endif'
    cat <<'SQL'
select to_regprocedure('public.fb_public_notebook_begin_chat(text,text,uuid[],jsonb,integer,boolean)') is null as needs_source_scope \gset
\if :needs_source_scope
SQL
    cat ../../supabase/migrations/0030_public_notebook_source_selection.sql
    printf '%s\n' '\endif'
    cat <<'SQL'
select to_regclass('public.fb_public_notebook_artifacts') is null as needs_artifacts \gset
\if :needs_artifacts
SQL
    cat ../../supabase/migrations/0031_public_notebook_notes_artifacts.sql
    printf '%s\n' '\endif'
    cat <<'SQL'
select to_regprocedure('public.fb_public_notebook_usage_today()') is null as needs_phase2 \gset
\if :needs_phase2
SQL
    cat ../../supabase/migrations/0032_public_notebook_phase2.sql
    printf '%s\n' '\endif'
    cat <<'SQL'
select to_regclass('public.fb_public_notebook_chunks') is null as needs_web_vectors \gset
\if :needs_web_vectors
SQL
    cat ../../supabase/migrations/0033_public_notebook_web_search_vectors.sql
    printf '%s\n' '\endif'
    cat ../../supabase/migrations/0034_public_notebook_fresh_web.sql
    printf '%s\n' "notify pgrst, 'reload schema';" 'commit;'
} | "${compose[@]}" exec -T db psql -X -U postgres -d notebook
"${compose[@]}" up -d --build rest api
for attempt in {1..30}; do
    if curl --silent --fail --max-time 2 http://127.0.0.1:18104/healthz; then
        printf '\n'
        exit 0
    fi
    sleep 2
done
"${compose[@]}" ps >&2
exit 1
