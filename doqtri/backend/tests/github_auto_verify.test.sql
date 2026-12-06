-- pgTAP tests for 20261206120000_github_auto_verify.sql (WP-4.8, DOQ-76).
--
--   pg_prove -d "$DATABASE_URL" doqtri/backend/tests/github_auto_verify.test.sql
--
-- Everything runs in one transaction that is rolled back. A user is "signed
-- in" by switching to the authenticated role with their id in the JWT claims;
-- the webhook and the routes write with the service role.
--
-- Cast: o owner of "acme", vw viewer of acme, x outsider.

begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000001', 'owner@example.com'),
  ('00000000-0000-4000-8000-000000000004', 'viewer@example.com'),
  ('00000000-0000-4000-8000-000000000005', 'outsider@example.com');
insert into public.workspaces (id, name, slug, created_by) values
  ('10000000-0000-4000-8000-000000000001', 'Acme', 'acme', '00000000-0000-4000-8000-000000000001');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000004', 'viewer');
insert into public.documents (id, user_id, workspace_id, title, markdown) values
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001', 'Plan', '# Plan');

create function pg_temp.sign_in(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- ---------------------------------------------------------------------------
-- Privileges: only the service role writes
-- ---------------------------------------------------------------------------

select ok(not has_table_privilege('anon', 'public.github_webhook_deliveries', 'select'), 'anon cannot read deliveries');
select ok(not has_table_privilege('authenticated', 'public.github_repo_connections', 'insert'), 'a client cannot connect a repo directly');
select ok(not has_table_privilege('authenticated', 'public.github_webhook_deliveries', 'insert'), 'a client cannot forge a delivery');
select ok(not has_table_privilege('authenticated', 'public.github_pending_anchors', 'insert'), 'a client cannot queue a node move');
select ok(not has_table_privilege('authenticated', 'public.github_pending_anchors', 'update'), 'a client cannot resolve one either');

set local role service_role;

select lives_ok(
  $$insert into public.github_repo_connections (id, workspace_id, repo, created_by)
    values ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'acme/rocket',
            '00000000-0000-4000-8000-000000000001')$$,
  'the route connects a repo');
select throws_ok(
  $$insert into public.github_repo_connections (workspace_id, repo) values ('10000000-0000-4000-8000-000000000001', 'acme/rocket')$$,
  '23505', null, 'one live connection per workspace and repo');
select throws_ok(
  $$insert into public.github_repo_connections (workspace_id, repo) values ('10000000-0000-4000-8000-000000000001', 'Acme/Rocket')$$,
  '23514', null, 'repos are stored in lower case');
select throws_ok(
  $$insert into public.github_repo_connections (workspace_id, repo) values ('10000000-0000-4000-8000-000000000001', 'acme/rocket; drop')$$,
  '23514', null, 'and only as owner/name');

-- ---------------------------------------------------------------------------
-- Deliveries: each processed once
-- ---------------------------------------------------------------------------

select lives_ok(
  $$insert into public.github_webhook_deliveries (delivery_id, connection_id, repo, event, action)
    values ('72d3162e-cc78-11e3-81ab-4c9367dc0958', '50000000-0000-4000-8000-000000000001', 'acme/rocket', 'pull_request', 'closed')$$,
  'a delivery is recorded');
select throws_ok(
  $$insert into public.github_webhook_deliveries (delivery_id, event) values ('72d3162e-cc78-11e3-81ab-4c9367dc0958', 'pull_request')$$,
  '23505', null, 'the same delivery id is refused: a replay does nothing');
select throws_ok(
  $$insert into public.github_webhook_deliveries (delivery_id, event) values ('x''; --', 'pull_request')$$,
  '23514', null, 'a delivery id is a GUID-like token');
select throws_ok(
  $$update public.github_webhook_deliveries set status = 'done' where delivery_id = '72d3162e-cc78-11e3-81ab-4c9367dc0958'$$,
  '23514', null, 'statuses are a fixed set');

-- ---------------------------------------------------------------------------
-- Pending anchors: one open per node and status, never a downgrade target
-- ---------------------------------------------------------------------------

select lives_ok(
  $$insert into public.github_pending_anchors (document_id, node_id, target_status, artifact_ref, delivery_id)
    values ('30000000-0000-4000-8000-000000000001', 'h2', 'Built', 'https://github.com/acme/rocket/pull/12',
            '72d3162e-cc78-11e3-81ab-4c9367dc0958')$$,
  'a node move is queued');
select throws_ok(
  $$insert into public.github_pending_anchors (document_id, node_id, target_status, artifact_ref)
    values ('30000000-0000-4000-8000-000000000001', 'h2', 'Built', 'https://github.com/acme/rocket/pull/12')$$,
  '23505', null, 'one open move per node and status');
select throws_ok(
  $$insert into public.github_pending_anchors (document_id, node_id, target_status, artifact_ref)
    values ('30000000-0000-4000-8000-000000000001', 'h3', 'Planned', 'x')$$,
  '23514', null, 'the webhook only ever queues Built or Verified');
select throws_ok(
  $$update public.github_pending_anchors set resolved_at = now(), resolved_tx = 'not-a-hash' where node_id = 'h2'$$,
  '23514', null, 'a resolution names a transaction hash');

reset role;

-- ---------------------------------------------------------------------------
-- Who reads
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.sign_in('00000000-0000-4000-8000-000000000004');
select is((select count(*)::int from public.github_repo_connections), 1, 'a viewer sees the workspace''s connections');
select is((select count(*)::int from public.github_webhook_deliveries), 1, 'and its deliveries');
select is((select count(*)::int from public.github_pending_anchors), 1, 'and its notes'' pending moves');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000005');
select is((select count(*)::int from public.github_webhook_deliveries) + (select count(*)::int from public.github_pending_anchors)
          + (select count(*)::int from public.github_repo_connections), 0, 'an outsider sees none of it');

reset role;
delete from public.documents where id = '30000000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.github_pending_anchors), 0, 'pending moves go with their note');

select * from finish();
rollback;
