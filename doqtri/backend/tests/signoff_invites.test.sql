-- pgTAP tests for 20261206110000_signoff_invites.sql (WP-4.8, DOQ-75).
--
--   pg_prove -d "$DATABASE_URL" doqtri/backend/tests/signoff_invites.test.sql
--
-- Everything runs in one transaction that is rolled back. A user is "signed
-- in" by switching to the authenticated role with their id in the JWT claims;
-- the invite route writes with the service role.
--
-- Cast:
--   o   owner@example.com     owner of the team workspace "acme"
--   vw  viewer@example.com    viewer of acme
--   rv  reviewer@example.com  an email account with a testnet passkey wallet
--   un  unconfirmed@example.com  a wallet, but the email isn't confirmed
--   x   outsider@example.com  nobody to acme
--   g   a wallet sign-in account (G…)

begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-000000000001', 'owner@example.com', now()),
  ('00000000-0000-4000-8000-000000000004', 'viewer@example.com', now()),
  ('00000000-0000-4000-8000-000000000008', 'reviewer@example.com', now()),
  ('00000000-0000-4000-8000-000000000009', 'unconfirmed@example.com', null),
  ('00000000-0000-4000-8000-000000000005', 'outsider@example.com', now()),
  ('00000000-0000-4000-8000-000000000007', 'gaaaa@stellar.doqtri.local', now());

insert into public.workspaces (id, name, slug, created_by) values
  ('10000000-0000-4000-8000-000000000001', 'Acme', 'acme', '00000000-0000-4000-8000-000000000001');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000004', 'viewer');

insert into public.documents (id, user_id, workspace_id, title, markdown) values
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001', 'Plan', '# Plan');

insert into public.smart_wallets (user_id, network, address, created_tx) values
  ('00000000-0000-4000-8000-000000000008', 'testnet', 'C' || repeat('R', 55), repeat('a', 64)),
  ('00000000-0000-4000-8000-000000000009', 'testnet', 'C' || repeat('U', 55), repeat('b', 64));
insert into public.wallet_accounts (address, user_id) values
  ('G' || repeat('A', 55), '00000000-0000-4000-8000-000000000007');

create function pg_temp.sign_in(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- ---------------------------------------------------------------------------
-- Schema and privileges
-- ---------------------------------------------------------------------------

select has_table('public', 'signoff_invites', 'signoff_invites exists');
select is((select relrowsecurity from pg_class where oid = 'public.signoff_invites'::regclass), true, 'RLS is on');
select ok(not has_table_privilege('anon', 'public.signoff_invites', 'select'), 'anon cannot select');
select ok(not has_table_privilege('authenticated', 'public.signoff_invites', 'insert'), 'a client cannot insert: only the invite route does');
select ok(not has_table_privilege('authenticated', 'public.signoff_invites', 'update'), 'a client cannot update');
select ok(not has_function_privilege('authenticated', 'public.signoff_wallet_for_email(text, text)', 'execute'),
          'a client cannot look up an email''s wallet');
select ok(not has_function_privilege('anon', 'public.signoff_user_for_address(text, text)', 'execute'),
          'anon cannot look up an address''s account');

-- ---------------------------------------------------------------------------
-- The service role's lookups and inserts
-- ---------------------------------------------------------------------------

set local role service_role;

select is((select address from public.signoff_wallet_for_email('Reviewer@Example.com ', 'testnet')),
          'C' || repeat('R', 55), 'an email resolves to its confirmed account''s passkey wallet, case-insensitively');
select is((select count(*)::int from public.signoff_wallet_for_email('reviewer@example.com', 'mainnet')), 0,
          'not to a wallet on another network');
select is((select count(*)::int from public.signoff_wallet_for_email('unconfirmed@example.com', 'testnet')), 0,
          'not for an unconfirmed email');
select is((select count(*)::int from public.signoff_wallet_for_email('outsider@example.com', 'testnet')), 0,
          'not for an account without a wallet');
select is(public.signoff_user_for_address('G' || repeat('A', 55), 'testnet'), '00000000-0000-4000-8000-000000000007'::uuid,
          'a G address resolves to its wallet sign-in account');
select is(public.signoff_user_for_address('C' || repeat('R', 55), 'testnet'), '00000000-0000-4000-8000-000000000008'::uuid,
          'a C address resolves to its passkey wallet''s account');
select is(public.signoff_user_for_address('G' || repeat('Z', 55), 'testnet'), null, 'an unknown address resolves to nobody');

select lives_ok(
  $$insert into public.signoff_invites (document_id, reviewer_address, invited_email, invitee_user_id, invited_by)
    values ('30000000-0000-4000-8000-000000000001', 'C' || repeat('R', 55), 'reviewer@example.com',
            '00000000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-000000000001')$$,
  'the route stores an invite by email');
select throws_ok(
  $$insert into public.signoff_invites (document_id, reviewer_address, invited_by)
    values ('30000000-0000-4000-8000-000000000001', 'C' || repeat('R', 55), '00000000-0000-4000-8000-000000000001')$$,
  '23505', null, 'one live invite per note and address');
select throws_ok(
  $$insert into public.signoff_invites (document_id, reviewer_address, invited_by)
    values ('30000000-0000-4000-8000-000000000001', 'not-an-address', '00000000-0000-4000-8000-000000000001')$$,
  '23514', null, 'the address must be a Stellar address');
select throws_ok(
  $$insert into public.signoff_invites (document_id, reviewer_address, invited_email, invited_by)
    values ('30000000-0000-4000-8000-000000000001', 'G' || repeat('B', 55), 'Mixed@Example.com', '00000000-0000-4000-8000-000000000001')$$,
  '23514', null, 'emails are stored in lower case');

update public.signoff_invites set revoked_at = now() where reviewer_address = 'C' || repeat('R', 55);
select lives_ok(
  $$insert into public.signoff_invites (document_id, reviewer_address, invitee_user_id, invited_by)
    values ('30000000-0000-4000-8000-000000000001', 'C' || repeat('R', 55),
            '00000000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-000000000001')$$,
  'once revoked, the address may be invited again');
reset role;

-- ---------------------------------------------------------------------------
-- Who reads
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.sign_in('00000000-0000-4000-8000-000000000004');
select is((select count(*)::int from public.signoff_invites), 2, 'a viewer of the workspace sees the note''s invites');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000008');
select is((select count(*)::int from public.signoff_invites where revoked_at is null), 1, 'the invitee sees the invite naming them');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000005');
select is((select count(*)::int from public.signoff_invites), 0, 'an outsider sees none');
select throws_ok(
  $$select * from public.signoff_wallet_for_email('reviewer@example.com', 'testnet')$$,
  '42501', null, 'and cannot probe an email');

reset role;
delete from public.documents where id = '30000000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.signoff_invites), 0, 'invites go with their note');

select * from finish();
rollback;
