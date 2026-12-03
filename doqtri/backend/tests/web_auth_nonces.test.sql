-- pgTAP tests for 20261203100000_web_auth_nonces.sql (WP-4.8, DOQ-65).
--
--   pg_prove -d "$DATABASE_URL" doqtri/backend/tests/web_auth_nonces.test.sql
--
-- Everything runs in one transaction that is rolled back, so now() is one
-- instant throughout. The SEP-10 endpoint and the session exchange call the
-- function with the service role.

begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

select has_table('public', 'web_auth_nonces', 'web_auth_nonces exists');
select ok((select relrowsecurity from pg_class where oid = 'public.web_auth_nonces'::regclass), 'with RLS on');
select ok(not has_table_privilege('anon', 'public.web_auth_nonces', 'select'), 'anon cannot read it');
select ok(not has_table_privilege('authenticated', 'public.web_auth_nonces', 'insert'), 'authenticated cannot write it');
select ok(not has_function_privilege('anon', 'public.consume_web_auth_nonce(text, timestamptz)', 'execute'),
  'anon cannot consume a nonce');
select ok(not has_function_privilege('authenticated', 'public.consume_web_auth_nonce(text, timestamptz)', 'execute'),
  'nor can authenticated');
select is(
  (select proconfig from pg_proc where oid = 'public.consume_web_auth_nonce(text, timestamptz)'::regprocedure),
  array['search_path=""'], 'the function pins an empty search_path');

-- ---------------------------------------------------------------------------
-- One-time use
-- ---------------------------------------------------------------------------

set local role service_role;
select is(public.consume_web_auth_nonce(repeat('a', 64), now() + interval '15 minutes'), true, 'a fresh key is taken');
select is(public.consume_web_auth_nonce(repeat('a', 64), now() + interval '15 minutes'), false, 'the same key again is refused');
select is(public.consume_web_auth_nonce(repeat('b', 64), now() + interval '15 minutes'), true, 'another key is its own');

-- Held for an hour past its expiry, then cleared by a later call.
insert into public.web_auth_nonces (key, expires_at) values
  (repeat('c', 64), now() - interval '10 minutes'),
  (repeat('d', 64), now() - interval '2 hours');
select is(public.consume_web_auth_nonce(repeat('c', 64), now()), false, 'a key that expired minutes ago is still held');
select is(public.consume_web_auth_nonce(repeat('d', 64), now()), true, 'one that expired over an hour ago was cleared');

select throws_ok($$ select public.consume_web_auth_nonce('not-a-hash', now()) $$, '22023', null,
  'a key that is not 64 hex digits is refused');
select throws_ok($$ select public.consume_web_auth_nonce(repeat('e', 64), now() + interval '2 days') $$, '22023', null,
  'an expiry more than a day out is refused');
reset role;

select * from finish();
rollback;
