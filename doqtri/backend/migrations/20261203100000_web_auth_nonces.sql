-- One-time use for web-auth challenges and tokens (WP-4.8, DOQ-65).
--
-- SEP-10 (POST /api/auth/sep10) must accept each signed challenge once, and
-- the session exchange (POST /api/auth/wallet/session) each token once. Both
-- record a key here before answering; SEP-45 (DOQ-66) will do the same.
--
--   web_auth_nonces         the used keys: sha256 hex of "sep10:<tx hash>"
--                           or "jwt:<jti>", hashed by the app (lib/web-auth.ts).
--                           Service role only.
--   consume_web_auth_nonce  records one key; true the first time, false while
--                           the key is held.
--
-- A key is held until an hour after its expiry, longer than any clock skew
-- between the app and the database, so an expired challenge can never come
-- back as fresh; then it is deleted by a later call.

create table public.web_auth_nonces (
  key        text primary key check (key ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);

comment on table public.web_auth_nonces is
  'Web-auth challenges and tokens already used, by sha256 (WP-4.8, DOQ-65). Service role only.';

create index web_auth_nonces_expires_idx on public.web_auth_nonces (expires_at);

alter table public.web_auth_nonces enable row level security;
revoke all on table public.web_auth_nonces from public, anon, authenticated;
grant select, insert, delete on table public.web_auth_nonces to service_role;

-- True when p_key was not held and now is; false when it already was. One
-- insert, so of two concurrent calls for one key exactly one gets true.
create function public.consume_web_auth_nonce(p_key text, p_expires_at timestamptz)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_inserted integer;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$'
     or p_expires_at is null or p_expires_at > now() + interval '1 day' then
    raise exception 'consume_web_auth_nonce: bad arguments' using errcode = '22023';
  end if;

  delete from public.web_auth_nonces n where n.expires_at < now() - interval '1 hour';

  insert into public.web_auth_nonces (key, expires_at) values (p_key, p_expires_at)
  on conflict (key) do nothing;
  get diagnostics v_inserted = row_count;
  return v_inserted = 1;
end;
$$;

revoke all on function public.consume_web_auth_nonce(text, timestamptz) from public, anon, authenticated;
grant execute on function public.consume_web_auth_nonce(text, timestamptz) to service_role;
