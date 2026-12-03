-- A retained copy of the contracts' Soroban events (WP-4.8, DOQ-63).
--
-- Soroban RPC keeps events for about 7 days on testnet (its ledger
-- retention window), so a document's on-chain history older than that can
-- only be read from somewhere that kept it. GET /api/chain/jobs, which
-- pg_cron runs every minute (20261025090000_chain_jobs_scheduler.sql), now
-- also runs the events indexer (doqtri/frontend/lib/stellar/events-indexer.ts):
-- for each contract (DoqtriRegistry always, DoqtriSignoff once
-- NEXT_PUBLIC_SIGNOFF_CONTRACT_ID is set) it pages getEvents from its stored
-- cursor and hands each page to ingest_chain_events(), which stores the
-- events and moves the cursor in one transaction.
--
--   chain_events         one row per contract event, keyed by the RPC's event
--                        id (unique across the network), with the topics as
--                        symbols, the raw topic and value XDR (base64), and
--                        what the indexer decoded: kind (doc, workspace,
--                        signoff, unknown), action, doc_id, workspace_id and
--                        the rest in `decoded`. DoqtriSignoff add, remove and
--                        attest events are decoded too (doc_id from the third
--                        topic); any other shape is kept raw.
--   chain_event_cursors  per contract: the getEvents cursor, the last ledger
--                        scanned, and first_ledger_covered, the first ledger
--                        of the unbroken run the table holds. The first run
--                        starts at the RPC's oldest retained ledger. When the
--                        indexer falls further behind than the RPC keeps, the
--                        run restarts at the oldest retained ledger and moves
--                        first_ledger_covered up to it: what was missed is a
--                        gap, and nothing before it is claimed complete.
--
-- Who can do what:
--
--   anon, authenticated  nothing on either table. chain_doc_events(contract,
--                        doc_id) answers one document's events: the rows
--                        whose decoded doc_id is exactly the one asked for,
--                        never a list of documents and never workspace
--                        membership events that name no document. That is
--                        the public audit page's rule (app/d/[docId]): it
--                        shows any document anchored on the registry to
--                        anyone, straight from the ledger, and a document
--                        has an event only once it is anchored. Event values
--                        carry only the doc_id, workspace id and wallet
--                        addresses, all public on the ledger; no title,
--                        heading or node id is stored.
--   service_role         reads both tables and writes only through
--                        ingest_chain_events().

create table public.chain_events (
  event_id         text primary key,
  contract_id      text not null check (contract_id ~ '^C[A-Z2-7]{55}$'),
  ledger           integer not null check (ledger > 0),
  ledger_closed_at timestamptz not null,
  tx_hash          text not null check (tx_hash ~ '^[0-9a-f]{64}$'),
  kind             text not null check (kind in ('doc', 'workspace', 'signoff', 'unknown')),
  action           text,
  topic_symbols    text[] not null,
  topic_xdr        text[] not null,
  value_xdr        text not null,
  doc_id           text,
  workspace_id     text,
  decoded          jsonb check (decoded is null or jsonb_typeof(decoded) = 'object'),
  ingested_at      timestamptz not null default now()
);

-- One document's history, oldest first.
create index chain_events_doc_idx on public.chain_events (contract_id, doc_id, ledger) where doc_id is not null;

create table public.chain_event_cursors (
  contract_id          text primary key check (contract_id ~ '^C[A-Z2-7]{55}$'),
  cursor               text not null,
  last_ledger          integer not null,
  first_ledger_covered integer not null check (first_ledger_covered <= last_ledger),
  updated_at           timestamptz not null default now()
);

alter table public.chain_events enable row level security;
alter table public.chain_event_cursors enable row level security;

revoke all on table public.chain_events, public.chain_event_cursors from public, anon, authenticated, service_role;
grant select on table public.chain_events, public.chain_event_cursors to service_role;

-- One page of the indexer: stores its events (an event already stored is
-- skipped, so a page fetched twice changes nothing) and moves the cursor, in
-- one transaction. The cursor moves only from p_expected_cursor (null: the
-- contract has none yet), so of two runs reading the same cursor only the
-- first stores its page; the other gets null and stops. Returns the number
-- of events newly stored. p_first_ledger_covered is given on the first page
-- and after a gap, and null otherwise (kept).
create function public.ingest_chain_events(
  p_contract_id          text,
  p_expected_cursor      text,
  p_cursor               text,
  p_last_ledger          integer,
  p_first_ledger_covered integer,
  p_events               jsonb
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_moved    integer;
  v_inserted integer;
begin
  if p_expected_cursor is null then
    insert into public.chain_event_cursors (contract_id, cursor, last_ledger, first_ledger_covered)
    values (p_contract_id, p_cursor, p_last_ledger, p_first_ledger_covered)
    on conflict (contract_id) do nothing;
  else
    update public.chain_event_cursors c
       set cursor = p_cursor,
           last_ledger = p_last_ledger,
           first_ledger_covered = coalesce(p_first_ledger_covered, c.first_ledger_covered),
           updated_at = now()
     where c.contract_id = p_contract_id
       and c.cursor = p_expected_cursor;
  end if;
  get diagnostics v_moved = row_count;
  if v_moved = 0 then
    return null;
  end if;

  insert into public.chain_events (
    event_id, contract_id, ledger, ledger_closed_at, tx_hash, kind, action,
    topic_symbols, topic_xdr, value_xdr, doc_id, workspace_id, decoded
  )
  select e.event_id, p_contract_id, e.ledger, e.ledger_closed_at, e.tx_hash, e.kind, e.action,
         e.topic_symbols, e.topic_xdr, e.value_xdr, e.doc_id, e.workspace_id, e.decoded
    from jsonb_populate_recordset(null::public.chain_events, coalesce(p_events, '[]'::jsonb)) e
  on conflict (event_id) do nothing;
  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

comment on function public.ingest_chain_events(text, text, text, integer, integer, jsonb) is
  'SECURITY DEFINER, service_role only. Stores one getEvents page and moves the contract''s cursor from p_expected_cursor in one transaction; null when the cursor had moved.';

-- One document's indexed events, for the audit page and DOQ-62. Takes the
-- contract and the doc_id only, answers nothing for a malformed doc_id, and
-- never lists documents.
--
--   complete   true only when the document's `register` event lies inside
--              the unbroken covered run, so every later event up to
--              last_ledger is here too, and no event of an unknown shape
--              (kind 'unknown', which might have concerned it) was stored
--              for the contract since. A document anchored before the
--              covered run, or moved in by import_document (which emits no
--              event), is never complete. DoqtriSignoff emits no register
--              event, so its documents are never complete either: nothing
--              records the contract's deploy ledger to compare coverage with.
--   events     oldest first, at most 500, after p_after_ledger when given.
--              A capped page ends at a ledger boundary (the ledger it would
--              split is left for the next page) and says truncated; ask
--              again with p_after_ledger = the last event's ledger.
--   last_ledger, updated_at  how far and when the indexer last got; callers
--              compare last_ledger with the RPC's latest ledger for staleness.
create function public.chain_doc_events(p_contract_id text, p_doc_id text, p_after_ledger integer default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with page as (
    select e.*, row_number() over (order by e.ledger, e.event_id) as n
      from public.chain_events e
     where e.contract_id = p_contract_id
       and e.doc_id = p_doc_id
       and (p_after_ledger is null or e.ledger > p_after_ledger)
     order by e.ledger, e.event_id
     limit 501
  ),
  cut as (select ledger from page where n = 501)
  select jsonb_build_object(
    'first_ledger_covered', c.first_ledger_covered,
    'last_ledger', c.last_ledger,
    'updated_at', c.updated_at,
    'complete', coalesce(exists (
      select 1 from public.chain_events r
       where r.contract_id = p_contract_id
         and r.doc_id = p_doc_id
         and r.kind = 'doc'
         and r.action = 'register'
         and r.ledger >= c.first_ledger_covered
         and not exists (
           select 1 from public.chain_events u
            where u.contract_id = p_contract_id
              and u.kind = 'unknown'
              and u.ledger >= r.ledger
         )
    ), false),
    'truncated', exists (select 1 from cut),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'event_id', e.event_id,
               'ledger', e.ledger,
               'ledger_closed_at', e.ledger_closed_at,
               'tx_hash', e.tx_hash,
               'kind', e.kind,
               'action', e.action,
               'doc_id', e.doc_id,
               'workspace_id', e.workspace_id,
               'decoded', e.decoded
             ) order by e.n)
        from page e
       where e.n <= 500
         and e.ledger < coalesce((select ledger from cut), 2147483647)
    ), '[]'::jsonb)
  )
  from (select 1) one
  left join public.chain_event_cursors c on c.contract_id = p_contract_id
  where p_doc_id ~ '^[A-Za-z0-9_-]{1,64}$';
$$;

comment on function public.chain_doc_events(text, text, integer) is
  'Public. One document''s indexed events {first_ledger_covered, last_ledger, updated_at, complete, truncated, events}, at most 500 after p_after_ledger; null for a malformed doc_id. Only rows whose doc_id is the one asked for.';

revoke all on function public.ingest_chain_events(text, text, text, integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_chain_events(text, text, text, integer, integer, jsonb) to service_role;
revoke all on function public.chain_doc_events(text, text, integer) from public;
grant execute on function public.chain_doc_events(text, text, integer) to anon, authenticated, service_role;
