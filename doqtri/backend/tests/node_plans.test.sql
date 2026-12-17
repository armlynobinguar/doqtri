-- pgTAP tests for 20261217110000_node_plans.sql (WP-1.7).
--
--   pg_prove -d "$DATABASE_URL" doqtri/backend/tests/node_plans.test.sql
--
-- Everything runs in one transaction that is rolled back. A user is "signed
-- in" by switching to the authenticated role with their id in the JWT claims.
--
-- Cast, in the team workspace "acme":
--   ...01  owner@example.com     owner
--   ...02  editor@example.com    editor
--   ...03  viewer@example.com    viewer
--   ...04  outsider@example.com  not a member

begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-000000000001', 'owner@example.com', now()),
  ('00000000-0000-4000-8000-000000000002', 'editor@example.com', now()),
  ('00000000-0000-4000-8000-000000000003', 'viewer@example.com', now()),
  ('00000000-0000-4000-8000-000000000004', 'outsider@example.com', now());
insert into public.workspaces (id, name, slug, created_by) values
  ('10000000-0000-4000-8000-000000000001', 'Acme', 'acme', '00000000-0000-4000-8000-000000000001');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'editor'),
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 'viewer');
insert into public.documents (id, user_id, workspace_id, title, markdown) values
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001', 'Plan', E'# Build\n\n# Ship');

create function pg_temp.sign_in(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
-- One call for the note, its heading's text left out where it doesn't matter.
create function pg_temp.set_plan(p_node text, p_label text, p_owner uuid, p_due date) returns void language sql as $$
  select public.set_node_plan('30000000-0000-4000-8000-000000000001', p_node, p_label, p_owner, p_due);
$$;
create function pg_temp.remap(p_version_offset integer, p_changes jsonb) returns integer language sql as $$
  select public.remap_node_plans('30000000-0000-4000-8000-000000000001',
    (select version + p_version_offset from public.documents where id = '30000000-0000-4000-8000-000000000001'), p_changes);
$$;

select is((select relrowsecurity from pg_class where oid = 'public.node_plans'::regclass), true, 'RLS is on');
select ok(not has_table_privilege('anon', 'public.node_plans', 'select'), 'anon cannot read plans');
select ok(not has_table_privilege('authenticated', 'public.node_plans', 'insert, update, delete'), 'a client cannot write them directly');
select ok(not has_function_privilege('authenticated', 'public.remap_node_plans(uuid, bigint, jsonb)', 'execute'), 'or move them');

-- ---------------------------------------------------------------------------
-- Setting
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.sign_in('00000000-0000-4000-8000-000000000002');
select lives_ok($$select pg_temp.set_plan('h1', ' Ship ', '00000000-0000-4000-8000-000000000003', '2026-12-20')$$, 'an editor gives a heading an owner, a viewer even, and a date');
select results_eq(
  $$select node_label, owner_id, due_on, detached, updated_by from public.node_plans$$,
  $$values ('Ship', '00000000-0000-4000-8000-000000000003'::uuid, date '2026-12-20', false, '00000000-0000-4000-8000-000000000002'::uuid)$$,
  'and the row says who, when and by whom');
select lives_ok($$select pg_temp.set_plan('h1', 'Ship', '00000000-0000-4000-8000-000000000002', null)$$, 'setting it again');
select is((select count(*)::int from public.node_plans), 1, 'changes the one row');
select is((select due_on from public.node_plans), null, 'both fields at once');
select throws_ok($$select pg_temp.set_plan('h1', 'Ship', '00000000-0000-4000-8000-000000000004', null)$$, '23514', null, 'an outsider cannot be an owner');
select throws_ok($$select pg_temp.set_plan('c1', 'Concept', null, '2026-12-20')$$, '23514', null, 'nor can a concept-map node have a plan');
select throws_ok($$select pg_temp.set_plan('h0', 'Build', null, '0026-12-20')$$, '23514', null, 'a date with a mistyped year is refused');
select lives_ok($$select pg_temp.set_plan('root', 'ignored', null, '2026-12-31')$$, 'the whole note can be due');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000003');
select is((select count(*)::int from public.node_plans), 2, 'a viewer sees the plans');
select throws_ok($$select pg_temp.set_plan('h1', 'Ship', null, '2026-12-20')$$, '42501', null, 'but sets none, not even their own');
select pg_temp.sign_in('00000000-0000-4000-8000-000000000004');
select is((select count(*)::int from public.node_plans), 0, 'an outsider sees none');
select throws_ok($$select pg_temp.set_plan('h1', 'Ship', null, null)$$, 'P0002', 'Note not found', 'and clears none');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000002');
select pg_temp.set_plan('root', '', null, null);
select is((select count(*)::int from public.node_plans), 1, 'clearing both removes the row');
select pg_temp.set_plan('h0', 'Build', null, '2026-12-18');
reset role;

-- ---------------------------------------------------------------------------
-- Following headings
-- ---------------------------------------------------------------------------

set local role service_role;
select is(pg_temp.remap(1, '[]'), null, 'a remap for another version writes nothing');
select is(pg_temp.remap(0, (select jsonb_agg(jsonb_build_object('id', id, 'node_id', case node_id when 'h0' then 'h1' else 'h0' end, 'detached', false))
                              from public.node_plans)),
          2, 'two rows swap places in one save');
select results_eq(
  $$select node_id, trail -> 0 ->> 'node_id', trail -> 0 -> 'from', node_since is not null from public.node_plans where node_label = 'Ship'$$,
  $$values ('h0', 'h1', 'null'::jsonb, true)$$, 'a moved row remembers the id it left');
do $$ begin
  for i in 1..12 loop
    perform pg_temp.remap(0, (select jsonb_agg(jsonb_build_object('id', id, 'node_id', 'h' || (10 + i), 'detached', true)) from public.node_plans where node_label = 'Ship'));
  end loop;
end $$;
select is((select jsonb_array_length(trail) from public.node_plans where node_label = 'Ship'), 10, 'up to ten of them');
reset role;

-- ---------------------------------------------------------------------------
-- Leaving
-- ---------------------------------------------------------------------------

delete from public.workspace_members
 where user_id = '00000000-0000-4000-8000-000000000002' and workspace_id = '10000000-0000-4000-8000-000000000001';
select is((select owner_id from public.node_plans where node_label = 'Ship'), '00000000-0000-4000-8000-000000000002'::uuid, 'someone who leaves stays named on their work');
delete from auth.users where id = '00000000-0000-4000-8000-000000000002';
select is((select count(*)::int from public.node_plans where owner_id is null), 2, 'a deleted account does not');

select * from finish();
rollback;
