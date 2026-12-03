-- pgTAP tests for 20261203130000_chain_events_indexer.sql (WP-4.8, DOQ-63).
--
--   pg_prove -d "$DATABASE_URL" doqtri/backend/tests/chain_events_indexer.test.sql
--
-- Everything runs in one transaction that is rolled back. The indexer writes
-- with the service role; the audit page may read as anon.
--
-- Registry R, coverage from ledger 100. Documents:
--   doc-new  registered at 120, updated at 130 (complete)
--   doc-old  updated at 110, registered before coverage (not complete)
--   doc-big  502 events, for the 500-event cap and paging
--   doc-late registered after a gap, then an unknown-shape event
-- plus a workspace membership event naming no document.

begin;
create extension if not exists pgtap with schema extensions;

select plan(41);

-- Tables, keys, RLS, grants
select has_table('public', 'chain_events', 'chain_events exists');
select has_table('public', 'chain_event_cursors', 'chain_event_cursors exists');
select col_is_pk('public', 'chain_events', 'event_id', 'the RPC event id is the key');
select col_is_pk('public', 'chain_event_cursors', 'contract_id', 'one cursor per contract');
select ok((select relrowsecurity from pg_class where oid = 'public.chain_events'::regclass), 'RLS on chain_events');
select ok((select relrowsecurity from pg_class where oid = 'public.chain_event_cursors'::regclass), 'RLS on chain_event_cursors');
select ok(not has_table_privilege('anon', 'public.chain_events', 'select'), 'anon cannot select events');
select ok(not has_table_privilege('authenticated', 'public.chain_events', 'select'), 'authenticated cannot select events');
select ok(not has_table_privilege('authenticated', 'public.chain_events', 'insert'), 'authenticated cannot insert events');
select ok(not has_table_privilege('anon', 'public.chain_event_cursors', 'select'), 'anon cannot select cursors');
select ok(has_table_privilege('service_role', 'public.chain_events', 'select'), 'service_role reads events');
select ok(not has_table_privilege('service_role', 'public.chain_events', 'insert'), 'service_role writes only through the function');
select ok(not has_function_privilege('anon', 'public.ingest_chain_events(text, text, text, integer, integer, jsonb)', 'execute'), 'anon cannot ingest');
select ok(not has_function_privilege('authenticated', 'public.ingest_chain_events(text, text, text, integer, integer, jsonb)', 'execute'), 'authenticated cannot ingest');
select ok(has_function_privilege('anon', 'public.chain_doc_events(text, text, integer)', 'execute'), 'anon may read a document''s events');

create function pg_temp.ev(p_id text, p_ledger int, p_kind text, p_action text, p_doc text, p_ws text default null)
returns jsonb language sql as $$
  select jsonb_build_object(
    'event_id', p_id, 'ledger', p_ledger, 'ledger_closed_at', '2026-12-01T00:00:00Z',
    'tx_hash', repeat('a', 64), 'kind', p_kind, 'action', p_action,
    'topic_symbols', jsonb_build_array(case when p_kind = 'doc' then 'doqtri' else 'doqtri_ws' end, p_action),
    'topic_xdr', jsonb_build_array('AAAADwAAAAZkb3F0cmkAAA=='), 'value_xdr', 'AAAADgAAAAdkb2MtbmV3AA==',
    'doc_id', p_doc, 'workspace_id', p_ws, 'decoded', '{}'::jsonb)
$$;

-- Ingest, as the indexer
set local role service_role;

select is(
  public.ingest_chain_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', null, 'c1', 115, 100,
    jsonb_build_array(pg_temp.ev('0000000000000000110-0000000001', 110, 'doc', 'update', 'doc-old'))),
  1, 'the first page creates the cursor and stores its event');

select is(
  public.ingest_chain_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'c1', 'c2', 140, null,
    jsonb_build_array(
      pg_temp.ev('0000000000000000110-0000000001', 110, 'doc', 'update', 'doc-old'),
      pg_temp.ev('0000000000000000120-0000000001', 120, 'doc', 'register', 'doc-new'),
      pg_temp.ev('0000000000000000125-0000000001', 125, 'workspace', 'edit_add', null, 'ws-1'),
      pg_temp.ev('0000000000000000130-0000000001', 130, 'doc', 'update', 'doc-new'))),
  3, 'an event already stored is skipped');

select is(
  (select row(cursor, last_ledger, first_ledger_covered)::text from public.chain_event_cursors),
  row('c2', 140, 100)::text, 'the cursor moved, first_ledger_covered kept');

select is(
  public.ingest_chain_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'c1', 'c-stale', 150, null,
    jsonb_build_array(pg_temp.ev('0000000000000000150-0000000001', 150, 'doc', 'update', 'doc-new'))),
  null, 'a run holding a stale cursor stores nothing');
select is((select cursor from public.chain_event_cursors), 'c2', '... and leaves the cursor alone');
select is((select count(*)::int from public.chain_events), 4, '... and its events are not stored');

select is(
  public.ingest_chain_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', null, 'c-dup', 10, 1, '[]'),
  null, 'a second first page for the same contract stores nothing');

select throws_ok(
  $$ insert into public.chain_events (event_id, contract_id, ledger, ledger_closed_at, tx_hash, kind, topic_symbols, topic_xdr, value_xdr)
     values ('x', 'CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 1, now(), repeat('a', 64), 'doc', '{}', '{}', '') $$,
  '42501', null, 'service_role cannot insert directly');

-- Reads, as the public audit page
reset role;
set local role anon;

select throws_ok('select * from public.chain_events', '42501', null, 'anon cannot read the table');

select is(
  jsonb_path_query_array(public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-new'), '$.events[*].action'),
  '["register", "update"]'::jsonb, 'a document''s own events, oldest first');
select is(
  public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-new') - 'events' - 'updated_at',
  '{"first_ledger_covered": 100, "last_ledger": 140, "complete": true, "truncated": false}'::jsonb,
  'registered inside the covered run: complete');
select isnt(
  public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-new') ->> 'updated_at',
  null, 'says when the indexer last moved the cursor');
select is(
  (public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-old') ->> 'complete')::boolean,
  false, 'registered before coverage: not complete');
select is(
  jsonb_array_length(public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-old') -> 'events'),
  1, '... though its indexed events are returned');
select is(
  public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', '%'),
  null, 'a malformed doc_id answers nothing (no wildcard listing)');
select is(
  public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-none') ->> 'events',
  '[]', 'an unknown document has no events');
select is(
  public.chain_doc_events('CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2', 'doc-new'),
  '{"first_ledger_covered": null, "last_ledger": null, "updated_at": null, "complete": false, "truncated": false, "events": []}'::jsonb,
  'another contract''s coverage is not borrowed');

-- Paging: 502 events for doc-big, ledgers 1001..1500 then 1500 again and
-- 1502, so the 500-event cap would split ledger 1500.
reset role;
set local role service_role;
select is(
  public.ingest_chain_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'c2', 'c2b', 1600, null,
    (select jsonb_agg(pg_temp.ev(lpad((1000 + least(i, 500) + (i / 502) * 2)::text, 19, '0') || '-' || lpad(i::text, 10, '0'),
                                 1000 + least(i, 500) + (i / 502) * 2, 'doc', 'update', 'doc-big'))
       from generate_series(1, 502) i)),
  502, 'a busy document''s 502 events are stored');
reset role;
set local role anon;
select is(
  (select row(jsonb_array_length(d -> 'events'), d ->> 'truncated', d #>> '{events,-1,ledger}')::text
     from public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-big') d),
  row(499, 'true', '1499')::text, 'capped at 500, ending at a ledger boundary, and says truncated');
select is(
  (select row(jsonb_array_length(d -> 'events'), d ->> 'truncated', d #>> '{events,0,ledger}')::text
     from public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-big', 1499) d),
  row(3, 'false', '1500')::text, 'the next page starts after the given ledger and holds the rest');

-- A gap moves first_ledger_covered past the document's register event.
reset role;
set local role service_role;
select is(
  public.ingest_chain_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'c2b', 'c3', 1800, 300, '[]'),
  0, 'after a gap the run restarts at the oldest retained ledger');
reset role;
set local role anon;
select is(
  (public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-new') ->> 'complete')::boolean,
  false, 'a document registered before a gap is no longer complete');

-- An event of unknown shape since a document's register event spoils completeness.
reset role;
set local role service_role;
select is(
  public.ingest_chain_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'c3', 'c4', 1900, null,
    jsonb_build_array(pg_temp.ev('0000000000000001850-0000000001', 1850, 'doc', 'register', 'doc-late'))),
  1, 'a document registered after the gap');
reset role;
set local role anon;
select is(
  (public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-late') ->> 'complete')::boolean,
  true, '... is complete');
reset role;
set local role service_role;
select is(
  public.ingest_chain_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'c4', 'c5', 2000, null,
    jsonb_build_array(pg_temp.ev('0000000000000001950-0000000001', 1950, 'unknown', 'update', null))),
  1, 'an unknown-shape event is stored');
reset role;
set local role anon;
select is(
  (public.chain_doc_events('CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ', 'doc-late') ->> 'complete')::boolean,
  false, '... and the document registered before it is no longer complete');

select * from finish();
rollback;
