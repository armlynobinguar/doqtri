-- pgTAP tests for 20261206100000_document_snapshots.sql (WP-4.8, DOQ-74).
--
--   pg_prove -d "$DATABASE_URL" doqtri/backend/tests/document_snapshots.test.sql
--
-- Everything runs in one transaction that is rolled back. A user is "signed
-- in" by switching to the authenticated role with their id in the JWT claims;
-- a public visitor is the anon role with no claims.
--
-- Cast:
--   o   owner@example.com     owner of the team workspace "acme"
--   ad  admin@example.com     admin of acme
--   ed  editor@example.com    editor of acme
--   vw  viewer@example.com    viewer of acme
--   x   outsider@example.com  member of nothing but their own workspace
--
-- Notes: P (acme, "Plan"), Q (acme, "Quiet"; its text is never published).
--
-- The hashes are SHA-256 of the UTF-8 text, as the app computes them
-- (lib/stellar/hash.ts), written out so a change on either side shows here:
--   '# Roadmap' || E'\n\n## Launch\n'            0700caa3…6b4d
--   '# Café ✓' || E'\r\n\n## Ship 🚀\n'            7e574153…b0c1

begin;
create extension if not exists pgtap with schema extensions;

select plan(37);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000001', 'owner@example.com'),
  ('00000000-0000-4000-8000-000000000002', 'admin@example.com'),
  ('00000000-0000-4000-8000-000000000003', 'editor@example.com'),
  ('00000000-0000-4000-8000-000000000004', 'viewer@example.com'),
  ('00000000-0000-4000-8000-000000000005', 'outsider@example.com');

insert into public.workspaces (id, name, slug, created_by) values
  ('10000000-0000-4000-8000-000000000001', 'Acme', 'acme', '00000000-0000-4000-8000-000000000001');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'admin'),
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 'editor'),
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000004', 'viewer');

insert into public.documents (id, user_id, workspace_id, title, markdown) values
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003',
   '10000000-0000-4000-8000-000000000001', 'Plan', '# Roadmap'),
  ('30000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003',
   '10000000-0000-4000-8000-000000000001', 'Quiet', '# Quiet');

create function pg_temp.sign_in(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.sign_out() returns void language sql as $$
  select set_config('request.jwt.claims', '', true);
$$;

-- ---------------------------------------------------------------------------
-- Schema and privileges
-- ---------------------------------------------------------------------------

select has_table('public', 'document_snapshots', 'document_snapshots exists');
select col_is_pk('public', 'document_snapshots', array['document_id', 'version'], 'one snapshot per note and version');
select is((select relrowsecurity from pg_class where oid = 'public.document_snapshots'::regclass), true, 'RLS is on');
select has_column('public', 'documents', 'publish_snapshots', 'documents.publish_snapshots exists');
select is((select column_default from information_schema.columns
            where table_schema = 'public' and table_name = 'documents' and column_name = 'publish_snapshots'),
          'false', 'publishing anchored text is off by default');
select ok(has_table_privilege('anon', 'public.document_snapshots', 'select'), 'anon may select (RLS decides which)');
select ok(not has_table_privilege('anon', 'public.document_snapshots', 'insert'), 'anon cannot insert');
select ok(not has_table_privilege('authenticated', 'public.document_snapshots', 'update'), 'nobody updates a snapshot: write-once');
select ok(not has_table_privilege('authenticated', 'public.document_snapshots', 'delete'), 'authenticated cannot delete');
select ok(not has_column_privilege('authenticated', 'public.document_snapshots', 'created_at', 'insert'), 'created_at is not the client''s to choose');

-- ---------------------------------------------------------------------------
-- The row agrees with its own text
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.sign_in('00000000-0000-4000-8000-000000000003');

select lives_ok(
  $$insert into public.document_snapshots (document_id, version, content_hash, markdown, source, created_by)
    values ('30000000-0000-4000-8000-000000000001', 1,
            '0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d',
            '# Roadmap' || E'\n\n## Launch\n', 'anchor', '00000000-0000-4000-8000-000000000003')$$,
  'an editor stores a version whose hash is its text''s SHA-256');
select lives_ok(
  $$insert into public.document_snapshots (document_id, version, content_hash, markdown, source, created_by)
    values ('30000000-0000-4000-8000-000000000001', 2,
            '7e574153a756f0cc51820d2bb75a7eefd4914a7532e55387cba09c29014cb0c1',
            '# Café ✓' || E'\r\n\n## Ship 🚀\n', 'backfill', '00000000-0000-4000-8000-000000000003')$$,
  'multi-byte text and CRLF hash the same in Postgres as in the app');
select throws_ok(
  $$insert into public.document_snapshots (document_id, version, content_hash, markdown, source, created_by)
    values ('30000000-0000-4000-8000-000000000001', 3,
            '0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d',
            '# Roadmap' || E'\n\n## Launch!\n', 'anchor', '00000000-0000-4000-8000-000000000003')$$,
  '23514', null, 'text that does not hash to content_hash is refused');
select throws_ok(
  $$insert into public.document_snapshots (document_id, version, content_hash, markdown, source, created_by)
    values ('30000000-0000-4000-8000-000000000001', 3,
            '0700CAA3A529A946917051445EE64465D49E09C6AA85F56066D8CB3D78AB6B4D',
            '# Roadmap' || E'\n\n## Launch\n', 'anchor', '00000000-0000-4000-8000-000000000003')$$,
  '23514', null, 'the hash is lower-case hex');
select throws_ok(
  $$insert into public.document_snapshots (document_id, version, content_hash, markdown, source, created_by)
    values ('30000000-0000-4000-8000-000000000001', 0,
            '0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d',
            '# Roadmap' || E'\n\n## Launch\n', 'anchor', '00000000-0000-4000-8000-000000000003')$$,
  '23514', null, 'versions start at 1');
select throws_ok(
  $$insert into public.document_snapshots (document_id, version, content_hash, markdown, source, created_by)
    values ('30000000-0000-4000-8000-000000000001', 3,
            '0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d',
            '# Roadmap' || E'\n\n## Launch\n', 'upload', '00000000-0000-4000-8000-000000000003')$$,
  '23514', null, 'source is anchor or backfill');
select throws_ok(
  $$insert into public.document_snapshots (document_id, version, content_hash, markdown, source, created_by)
    values ('30000000-0000-4000-8000-000000000001', 1,
            '0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d',
            '# Roadmap' || E'\n\n## Launch\n', 'anchor', '00000000-0000-4000-8000-000000000003')$$,
  '23505', null, 'a version is stored once');

-- ---------------------------------------------------------------------------
-- Who may write
-- ---------------------------------------------------------------------------

select throws_ok(
  $$insert into public.document_snapshots (document_id, version, content_hash, markdown, source, created_by)
    values ('30000000-0000-4000-8000-000000000001', 5,
            '0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d',
            '# Roadmap' || E'\n\n## Launch\n', 'anchor', '00000000-0000-4000-8000-000000000002')$$,
  '42501', null, 'an editor cannot store a snapshot in someone else''s name');

select throws_ok(
  $$update public.document_snapshots set markdown = 'x' where version = 1$$,
  '42501', null, 'an editor cannot rewrite a stored version');
select throws_ok(
  $$delete from public.document_snapshots where version = 1$$,
  '42501', null, 'an editor cannot delete a stored version');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000004');
select throws_ok(
  $$insert into public.document_snapshots (document_id, version, content_hash, markdown, source, created_by)
    values ('30000000-0000-4000-8000-000000000001', 5,
            '0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d',
            '# Roadmap' || E'\n\n## Launch\n', 'anchor', '00000000-0000-4000-8000-000000000004')$$,
  '42501', null, 'a viewer cannot store a snapshot');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000005');
select throws_ok(
  $$insert into public.document_snapshots (document_id, version, content_hash, markdown, source, created_by)
    values ('30000000-0000-4000-8000-000000000001', 5,
            '0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d',
            '# Roadmap' || E'\n\n## Launch\n', 'anchor', '00000000-0000-4000-8000-000000000005')$$,
  '42501', null, 'an outsider cannot store a snapshot');

-- ---------------------------------------------------------------------------
-- Who may read, before anything is published
-- ---------------------------------------------------------------------------

select pg_temp.sign_in('00000000-0000-4000-8000-000000000004');
select is((select count(*)::int from public.document_snapshots), 2, 'a viewer of the workspace reads its snapshots');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000005');
select is((select count(*)::int from public.document_snapshots), 0, 'an outsider reads none while the text is unpublished');

reset role;
set local role anon;
select pg_temp.sign_out();
select is((select count(*)::int from public.document_snapshots), 0, 'a public visitor reads none while the text is unpublished');

-- Publishing headings alone does not publish the text.
reset role;
update public.documents set publish_headings = true where id = '30000000-0000-4000-8000-000000000001';
set local role anon;
select is((select count(*)::int from public.document_snapshots), 0, 'published headings alone keep the text private');

-- ---------------------------------------------------------------------------
-- Publishing the anchored text: admins and the owner only
-- ---------------------------------------------------------------------------

reset role;
set local role authenticated;
select pg_temp.sign_in('00000000-0000-4000-8000-000000000003');
select throws_ok(
  $$update public.documents set publish_snapshots = true where id = '30000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'an editor cannot publish the anchored text');
select lives_ok(
  $$update public.documents set updated_at = now() where id = '30000000-0000-4000-8000-000000000001'$$,
  'an editor still writes the note''s other columns');
select throws_ok(
  $$insert into public.documents (user_id, workspace_id, title, markdown, publish_snapshots)
    values ('00000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'Loud', '', true)$$,
  '42501', null, 'an editor cannot create a note with its text published');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000002');
select lives_ok(
  $$update public.documents set publish_snapshots = true where id = '30000000-0000-4000-8000-000000000001'$$,
  'an admin publishes the anchored text');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000001');
select lives_ok(
  $$update public.documents set publish_snapshots = publish_snapshots where id = '30000000-0000-4000-8000-000000000002'$$,
  'the owner may write the flag too');

-- ---------------------------------------------------------------------------
-- Who may read, once published
-- ---------------------------------------------------------------------------

reset role;
set local role anon;
select pg_temp.sign_out();
select is((select count(*)::int from public.document_snapshots where document_id = '30000000-0000-4000-8000-000000000001'),
          2, 'a public visitor reads a published note''s snapshots');
select is((select count(*)::int from public.document_snapshots where document_id = '30000000-0000-4000-8000-000000000002'),
          0, 'and no other note''s');
select is((select public.document_snapshots_published('30000000-0000-4000-8000-000000000002')), false,
          'the flag helper answers false for an unpublished note');
select is((select public.document_snapshots_published('99999999-0000-4000-8000-000000000000')), false,
          'and for a note that does not exist');

reset role;
set local role authenticated;
select pg_temp.sign_in('00000000-0000-4000-8000-000000000005');
select is((select count(*)::int from public.document_snapshots), 2, 'a signed-in outsider reads the published ones');

-- ---------------------------------------------------------------------------
-- Snapshots go with their note
-- ---------------------------------------------------------------------------

reset role;
delete from public.documents where id = '30000000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.document_snapshots), 0, 'deleting the note deletes its snapshots');

select * from finish();
rollback;
