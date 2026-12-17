-- pgTAP tests for 20261217100000_note_comments.sql (WP-1.7).
--
--   pg_prove -d "$DATABASE_URL" doqtri/backend/tests/note_comments.test.sql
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

select plan(39);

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
-- The threads and comments made along the way, by name.
create temp table made (name text primary key, thread_id uuid, comment_id uuid) on commit drop;
grant all on made to authenticated, service_role;
create function pg_temp.thread_of(p_name text) returns uuid language sql as $$ select thread_id from made where name = p_name $$;
create function pg_temp.comment_of(p_name text) returns uuid language sql as $$ select comment_id from made where name = p_name $$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

select is((select bool_and(relrowsecurity) from pg_class
            where oid in ('public.comment_threads'::regclass, 'public.note_comments'::regclass, 'public.comment_mentions'::regclass)),
          true, 'RLS is on for all three tables');
select ok(not has_table_privilege('anon', 'public.note_comments', 'select'), 'anon cannot read comments');
select ok(not has_table_privilege('authenticated', 'public.note_comments', 'insert, update, delete'), 'a client cannot write comments directly');
select ok(not has_table_privilege('authenticated', 'public.comment_mentions', 'insert, update'), 'nor mentions');
select ok(not has_function_privilege('anon', 'public.add_comment(uuid, text, uuid, text, text)', 'execute'), 'anon cannot comment');
select ok(not has_function_privilege('authenticated', 'public.remap_comment_threads(uuid, bigint, jsonb)', 'execute'), 'a client cannot move threads');
select ok(not has_function_privilege('authenticated', 'public.sync_comment_mentions(uuid, uuid)', 'execute'), 'nor write mentions by hand');

-- ---------------------------------------------------------------------------
-- Commenting
-- ---------------------------------------------------------------------------

set local role authenticated;
select pg_temp.sign_in('00000000-0000-4000-8000-000000000003');

select lives_ok(
  $$insert into made select 'ask', * from public.add_comment('30000000-0000-4000-8000-000000000001',
      '  Who ships this, @{00000000-0000-4000-8000-000000000002} or @{00000000-0000-4000-8000-000000000003}? cc @{00000000-0000-4000-8000-000000000004}  ',
      null, 'h1', ' Ship ')$$, 'a viewer starts a thread on a heading');
select results_eq(
  $$select node_id, node_label, detached, created_by from public.comment_threads$$,
  $$values ('h1', 'Ship', false, '00000000-0000-4000-8000-000000000003'::uuid)$$, 'the thread keeps the heading and its text');
select is((select left(body, 9) from public.note_comments), 'Who ships', 'the body is trimmed');
reset role;
select results_eq(
  $$select user_id from public.comment_mentions$$, $$values ('00000000-0000-4000-8000-000000000002'::uuid)$$,
  'only members are mentioned: not the author, not an outsider');
set local role authenticated;

select throws_ok($$select public.add_comment('30000000-0000-4000-8000-000000000001', '   ')$$, '23514', null, 'an empty comment is refused');
select throws_ok($$select public.add_comment('30000000-0000-4000-8000-000000000001', repeat('a', 4001))$$, '23514', null, 'so is one over 4,000 characters');
select throws_ok($$select public.add_comment('30000000-0000-4000-8000-000000000001', 'hi', null, 'c3', 'Concept')$$, '23514', null, 'and one on a concept-map node');
select throws_ok($$select public.add_comment('30000000-0000-4000-8000-000000000001', 'hi', gen_random_uuid())$$, 'P0002', 'This thread is gone', 'and a reply to no thread');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000004');
select is((select count(*)::int from public.comment_threads), 0, 'an outsider sees no thread');
select is((select count(*)::int from public.note_comments), 0, 'and no comment');
select throws_ok($$select public.add_comment('30000000-0000-4000-8000-000000000001', 'hi')$$, 'P0002', 'Note not found', 'and cannot comment');
select throws_ok(format($$select public.delete_comment(%L)$$, pg_temp.comment_of('ask')), 'P0002', 'Note not found', 'or delete one');

-- ---------------------------------------------------------------------------
-- Mentions
-- ---------------------------------------------------------------------------

select pg_temp.sign_in('00000000-0000-4000-8000-000000000002');
select is(public.unread_mentions(), 1, 'the editor has one unread mention');
select results_eq(
  $$select document_title, node_label, read_at is null, resolved from public.my_mentions()$$,
  $$values ('Plan', 'Ship', true, false)$$, 'the inbox says where');
select is((select people from public.my_mentions()),
          '{"00000000-0000-4000-8000-000000000002": "editor@example.com", "00000000-0000-4000-8000-000000000003": "viewer@example.com"}'::jsonb,
          'and names the author and whoever is mentioned, and nobody else');
do $$ begin perform public.mark_mentions_read(pg_temp.thread_of('ask')); end $$;
select is(public.unread_mentions(), 0, 'reading the thread clears it');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000003');
select is((select count(*)::int from public.comment_mentions), 0, 'nobody sees who else was mentioned through the table');
select lives_ok(
  format($$select public.edit_comment(%L, 'Who ships this, @{00000000-0000-4000-8000-000000000002}? @{00000000-0000-4000-8000-000000000001}')$$, pg_temp.comment_of('ask')),
  'the author edits their comment');
select pg_temp.sign_in('00000000-0000-4000-8000-000000000002');
select is(public.unread_mentions(), 0, 'an edit does not mention someone twice');
select pg_temp.sign_in('00000000-0000-4000-8000-000000000001');
select is(public.unread_mentions(), 1, 'but mentions whoever it adds');
select throws_ok(format($$select public.edit_comment(%L, 'mine now')$$, pg_temp.comment_of('ask')), '42501', null, 'not even the owner edits someone else''s');

-- ---------------------------------------------------------------------------
-- Resolving, replying and deleting
-- ---------------------------------------------------------------------------

select pg_temp.sign_in('00000000-0000-4000-8000-000000000002');
do $$ begin perform public.set_thread_resolved(pg_temp.thread_of('ask'), true); end $$;
select is((select resolved_by from public.comment_threads), '00000000-0000-4000-8000-000000000002'::uuid, 'an editor resolves a thread');
insert into made select 'reply', * from public.add_comment('30000000-0000-4000-8000-000000000001', 'I do.', pg_temp.thread_of('ask'));
select is((select resolved_at from public.comment_threads), null, 'a reply reopens it');
insert into made select 'own', * from public.add_comment('30000000-0000-4000-8000-000000000001', 'A note on the whole plan');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000003');
select lives_ok(format($$select public.set_thread_resolved(%L, true)$$, pg_temp.thread_of('ask')), 'a viewer resolves the thread they started');
select throws_ok(format($$select public.set_thread_resolved(%L, true)$$, pg_temp.thread_of('own')), '42501', null, 'but nobody else''s');
select throws_ok(format($$select public.delete_comment(%L)$$, pg_temp.comment_of('reply')), '42501', null, 'and deletes nobody else''s comment');

select pg_temp.sign_in('00000000-0000-4000-8000-000000000001');
do $$ begin perform public.delete_comment(pg_temp.comment_of('ask')); end $$;
select is((select count(*)::int from public.comment_threads where id = pg_temp.thread_of('ask')), 1, 'the owner deletes a comment, and the thread keeps its replies');
do $$ begin perform public.delete_comment(pg_temp.comment_of('reply')); end $$;
select is((select count(*)::int from public.comment_threads where id = pg_temp.thread_of('ask')), 0, 'the thread goes with its last comment');
reset role;

-- ---------------------------------------------------------------------------
-- Following headings, and leaving
-- ---------------------------------------------------------------------------

set local role service_role;
select is(public.remap_comment_threads('30000000-0000-4000-8000-000000000001',
            (select version from public.documents where id = '30000000-0000-4000-8000-000000000001') + 1,
            jsonb_build_array(jsonb_build_object('id', pg_temp.thread_of('own'), 'node_id', 'h0', 'detached', false))),
          null, 'a remap for another version writes nothing');
select is(public.remap_comment_threads('30000000-0000-4000-8000-000000000001',
            (select version from public.documents where id = '30000000-0000-4000-8000-000000000001'),
            jsonb_build_array(jsonb_build_object('id', pg_temp.thread_of('own'), 'node_id', 'h0', 'node_label', 'Build', 'detached', true))),
          1, 'one for this version moves the thread');
reset role;

insert into public.note_comments (thread_id, author_id, body)
  select pg_temp.thread_of('own'), '00000000-0000-4000-8000-000000000003', 'again' from generate_series(1, 20);
set local role authenticated;
select pg_temp.sign_in('00000000-0000-4000-8000-000000000003');
select throws_ok($$select public.add_comment('30000000-0000-4000-8000-000000000001', 'once more')$$, '54000', null, 'a flood of comments is stopped');
reset role;

delete from auth.users where id = '00000000-0000-4000-8000-000000000003';
select is((select count(*)::int from public.note_comments where body = 'again' and author_id is null), 20, 'a deleted account''s comments stay, without it');

select * from finish();
rollback;
