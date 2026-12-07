# Events indexer (WP-4.8, DOQ-63)

Soroban RPC serves `getEvents` only for its retention window, about 7 days on testnet
(`ledgerRetentionWindow` 120,960 ledgers). The indexer keeps a copy of every contract event
in `public.chain_events` so a document's on-chain history outlives that window. It never shows
history as complete when part of it may predate what was indexed.

| Piece | Where |
| --- | --- |
| Tables, ingest and read functions | `doqtri/backend/migrations/20261203130000_chain_events_indexer.sql` |
| pgTAP tests | `doqtri/backend/tests/chain_events_indexer.test.sql` |
| Indexer, decoder, `getDocEvents()` | `doqtri/frontend/lib/stellar/events-indexer.ts` |
| Scheduled run | `GET /api/chain/jobs` (`app/api/chain/jobs/route.ts`), reported as `events` |

## Contracts indexed

- **DoqtriRegistry**, always: `CONTRACT_ID` (testnet `CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ`).
- **DoqtriSignoff**, once `NEXT_PUBLIC_SIGNOFF_CONTRACT_ID` is set (DOQ-59). Unset: not indexed. A value
  that is not a contract address (`C…` StrKey) is treated as unset, with one warning at startup.

The superseded registry (`LEGACY_CONTRACT_IDS`) is not indexed: it takes no new writes.

## Events and their shapes

From `contract/src/lib.rs`. Each row keeps the topics as symbols (`topic_symbols`, null where a
topic is not a symbol), the raw topic and value XDR in base64 (`topic_xdr`, `value_xdr`), and the
decoded fields below.

### DoqtriRegistry: document events, `kind = 'doc'`

| Topics | Value | Decoded |
| --- | --- | --- |
| `("doqtri", register \| update \| node)` | `doc_id: String` | `doc_id` |
| `("doqtri", update \| node \| register, signer: Address)` (the `*_as` calls, `anchor_as`) | `doc_id: String` | `doc_id`, `decoded.signer` |

`register` is a document's first anchor (`register_document`, or `anchor`/`anchor_as` of a new
document). The node event carries the doc_id only, not the node id. `import_document` and
`import_node` (registry migration) emit no event.

### DoqtriRegistry: workspace events, `kind = 'workspace'`

| Topics | Value | Decoded |
| --- | --- | --- |
| `("doqtri_ws", ws_create \| admin_add \| admin_rm \| edit_add \| edit_rm)` | `(workspace_id, subject, caller)` | `workspace_id`, `decoded.subject`, `decoded.caller` |
| `("doqtri_ws", ws_xfer \| ws_recov)` | `(workspace_id, new_owner, previous_owner)` | `workspace_id`, `decoded.new_owner`, `decoded.previous_owner` |
| `("doqtri_ws", assign)` | `(doc_id, workspace_id, workspace_owner)` | `doc_id`, `workspace_id`, `decoded.owner` |
| `("doqtri_ws", unassign)` | `(doc_id, workspace_id)` | `doc_id`, `workspace_id` |
| `("doqtri_ws", revoker)` | `revoker: Address` | `decoded.revoker` |

A registry event in any other shape is stored raw with `kind = 'unknown'`; nothing is guessed.

### DoqtriSignoff, `kind = 'signoff'`

From the DOQ-58 contract:

| Topics | Value | Decoded |
| --- | --- | --- |
| `("signoff", add \| remove, doc_id: String)` | `(reviewer: Address, owner: Address)` | `doc_id`, `decoded.reviewer`, `decoded.owner` |
| `("signoff", attest, doc_id: String)` | `(version: u32, reviewer: Address, note_hash: BytesN<32>)` | `doc_id`, `decoded.version` (number), `decoded.reviewer`, `decoded.note_hash` (hex) |

The doc_id must match the audit page's shape (`^[A-Za-z0-9_-]{1,64}$`). A `"signoff"` event in any
other shape is stored raw with `kind = 'signoff'`, its `action`, and `doc_id` null; an event from
that contract without a `"signoff"` first topic is `unknown`.

Events are skipped only when the RPC marks them `inSuccessfulContractCall: false`; current RPCs
emit successful calls only and leave the flag out. Every `unknown` decode logs
`[chain/events] <contract>: event at ledger N has an unknown shape, stored raw`.

## How a run works

`GET /api/chain/jobs` runs every minute from pg_cron (and once a day from the Vercel cron), and
calls `runEventsIndexer()` beside the other jobs; a failure there never stops them. Per contract:

1. Read its row in `chain_event_cursors` and the RPC's `getHealth` (per contract). No row yet:
   start at `oldestLedger + 10` (the window's edge moves as ledgers close, so a request right at
   it can be refused as out of range; `history.ts` uses the same margin) and record that ledger
   as `first_ledger_covered`. If the RPC still refuses it, nothing is stored and the next run
   tries again from fresh health.
2. Page `getEvents` (filter: that contract, 200 events a page). Each call scans at most 10,000
   ledgers, so an empty page still moves the cursor. Each page goes to `ingest_chain_events()`,
   which stores its events (an event id already stored is skipped) and moves the cursor in one
   transaction, only from the cursor the page was read from: of two overlapping runs, the second
   stops (`superseded`).
3. Stop when caught up (cursor at the RPC's latest ledger), after 20 pages, or once the run's
   45 s budget is spent (checked before each page, shared across contracts; pg_net gives up on
   the route after 60 s). Each RPC call times out after 10 s. The first run covers the whole
   7-day window in about 13 pages.

An RPC or database error, or a page whose cursor is empty or not a TOID, leaves the cursor where
the last stored page put it; the next run goes on from there. RPC errors are logged with
`logError`, which masks a keyed `SOROBAN_RPC_URL`.

## Gaps and completeness

`chain_event_cursors.first_ledger_covered` is the first ledger of the unbroken run the table
holds, and `last_ledger` the last ledger scanned.

- If the indexer falls behind further than the RPC keeps (`oldestLedger > last_ledger`, e.g. the
  scheduler was down for over a week), the run restarts at the RPC's oldest ledger + 10, logs
  `[chain/events] … events in between are not indexed`, reports `gap: true`, and moves
  `first_ledger_covered` up to that ledger. Rows from before the gap stay, but are no longer
  part of the covered run.
- `chain_doc_events(contract, doc_id)` and `getDocEvents()` return `complete: true` only when the
  document's `register` event lies at or after `first_ledger_covered` and no `unknown`-shape event
  was stored for the contract at or after that register ledger (it might have concerned the
  document). A document anchored before coverage started, one anchored before a gap, or one moved
  in by `import_document` is never complete: show its indexed events as partial ("history before
  ledger N is not indexed"). Complete means through `last_ledger`; later events are not indexed
  yet.
- DoqtriSignoff: `complete` is always false. Its documents have no register event there, and
  nothing records the contract's deploy ledger: the first run starts at the RPC's oldest retained
  ledger, which is after the deploy whenever the env var was set more than about 7 days after
  DOQ-59 deployed it, so a start-ledger rule could claim completeness falsely.
- Staleness: callers compare `last_ledger` (and `updated_at`, when the cursor last moved) with the
  RPC's latest ledger; events after `last_ledger` are not indexed yet.

First ledger covered: set by the first run on each environment. A read-only dry run against
public testnet on 3 Dec 2026 covered ledgers 5,929,288 to 6,050,249 and found no registry events
in that window (nothing was written to it in the past week), so decoding was checked only by the
unit tests. Once the migration is applied, read the real value with:

```sql
select contract_id, first_ledger_covered, last_ledger, updated_at from public.chain_event_cursors;
```

## Who can read what

Both tables have RLS on; `anon` and `authenticated` have no table access, `service_role` reads
them and writes only through `ingest_chain_events()`. Reads go through
`chain_doc_events(p_contract_id, p_doc_id, p_after_ledger)` (security definer, callable by `anon`): one document's
events, only rows whose decoded `doc_id` is exactly the one asked for, never a list of documents
and never workspace events that name no document; a malformed doc id gets null. That mirrors the
public audit page (`app/d/[docId]`), which shows any anchored document to anyone straight from the
ledger. Event data is the doc id, workspace id and wallet addresses, all public on the ledger.

## Reading events

```ts
import { getDocEvents } from "@/lib/stellar/events-indexer";
const history = await getDocEvents(supabase, docId);
// { events: [{ event_id, ledger, ledger_closed_at, tx_hash, kind, action, doc_id, workspace_id, decoded }],
//   firstLedgerCovered, lastLedger, updatedAt, complete, truncated }
const more = history?.truncated ? await getDocEvents(supabase, docId, history.events.at(-1)!.ledger) : null;
```

At most 500 events come back per call, oldest first. A capped page ends at a ledger boundary
(the ledger it would split goes to the next page) and has `truncated: true`; ask again with
`afterLedger` = the last event's ledger. `getDocEvents()` reads the registry by default; pass a
contract id as its fourth argument for another indexed contract.

The audit page's "Review sign-off" section (DOQ-62, `lib/stellar/signoff-audit.ts`) reads
DoqtriSignoff's events this way, only for transaction links: the reviewers and attestations
themselves come from the contract. Version history does not use the indexer yet.

## Running it by hand

Call the scheduled route with the app's `CRON_SECRET`:

```sh
curl -s -H "Authorization: Bearer $CRON_SECRET" https://<doqtri host>/api/chain/jobs | jq .events
```

Each entry is `{ contractId, kind, stored, pages, lastLedger, caughtUp, gap, superseded }`, or
`{ contractId, kind, error }` for a contract that could not be indexed. Run it again until
`caughtUp` is true; re-running is always safe.
