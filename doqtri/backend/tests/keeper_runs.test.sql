-- pgTAP tests for 20261210100000_keeper_runs.sql (WP-4.8, DOQ-77): the
-- keeper's run log is closed to anon and authenticated, the service role
-- inserts and reads it, its checks refuse malformed rows, and
-- keeper_spent_24h() sums only real runs on one network in the last day.
--
--   pg_prove -d "$DATABASE_URL" doqtri/backend/tests/keeper_runs.test.sql
--
-- Everything runs in one transaction that is rolled back.

begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

select has_table('public', 'keeper_runs', 'keeper_runs exists');
select ok((select relrowsecurity from pg_class where oid = 'public.keeper_runs'::regclass),
  'row level security is on');
select ok(not has_table_privilege('anon', 'public.keeper_runs', 'select'), 'anon cannot read runs');
select ok(not has_table_privilege('authenticated', 'public.keeper_runs', 'select'), 'authenticated cannot read runs');
select ok(not has_table_privilege('authenticated', 'public.keeper_runs', 'insert'), 'authenticated cannot record runs');
select ok(not has_table_privilege('service_role', 'public.keeper_runs', 'update'), 'the service role never updates a run');
select ok(not has_function_privilege('authenticated', 'public.keeper_spent_24h(text)', 'execute'),
  'authenticated cannot read the spend');

set local role service_role;

insert into public.keeper_runs (network, command, dry_run, trigger, status, exit_code, started_at, finished_at, fee_stroops)
values
  ('testnet', 'extend', false, 'schedule', 'ok',    0, now() - interval '2 hours',  now() - interval '1 hour', 100),
  ('testnet', 'extend', false, 'manual',   'alert', 4, now() - interval '3 hours',  now() - interval '2 hours', 50),
  ('testnet', 'extend', true,  'manual',   'ok',    0, now() - interval '1 hour',   now(), 9999),
  ('testnet', 'extend', false, 'schedule', 'ok',    0, now() - interval '30 hours', now() - interval '29 hours', 7000),
  ('mainnet', 'extend', false, 'schedule', 'ok',    0, now() - interval '2 hours',  now() - interval '1 hour', 3);

select is(public.keeper_spent_24h('testnet'), 150::bigint, 'testnet spend: real runs of the last 24 hours only');
select is(public.keeper_spent_24h('mainnet'), 3::bigint, 'each network is counted on its own');
select is((select count(*)::int from public.keeper_runs), 5, 'the service role reads what it recorded');

select throws_ok(
  $$insert into public.keeper_runs (network, command, dry_run, trigger, status, exit_code, started_at, finished_at)
    values ('futurenet', 'extend', false, 'manual', 'ok', 0, now(), now())$$,
  '23514', null, 'an unknown network is refused');
select throws_ok(
  $$insert into public.keeper_runs (network, command, dry_run, trigger, status, exit_code, started_at, finished_at)
    values ('testnet', 'extend', false, 'manual', 'ok', 0, now(), now() - interval '1 minute')$$,
  '23514', null, 'a run cannot finish before it starts');
select throws_ok(
  $$insert into public.keeper_runs (network, command, dry_run, trigger, status, exit_code, started_at, finished_at, operator)
    values ('testnet', 'extend', false, 'manual', 'ok', 0, now(), now(), 'SBADSECRET')$$,
  '23514', null, 'the operator is a public key, never anything else');
select throws_ok(
  $$insert into public.keeper_runs (network, command, dry_run, trigger, status, exit_code, started_at, finished_at, alerts)
    values ('testnet', 'extend', false, 'manual', 'ok', 0, now(), now(), '{}')$$,
  '23514', null, 'alerts are a list');

reset role;

select * from finish();
rollback;
