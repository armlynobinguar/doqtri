/**
 * The contracts' Soroban events, kept past the RPC's retention (server-only,
 * WP-4.8, DOQ-63).
 *
 * Soroban RPC serves getEvents for about 7 days on testnet. GET
 * /api/chain/jobs, which pg_cron runs every minute, calls runEventsIndexer():
 * for DoqtriRegistry, and DoqtriSignoff once SIGNOFF_CONTRACT_ID is set, it
 * pages getEvents from the stored cursor and stores each page with
 * ingest_chain_events() (backend/migrations/20261203130000_chain_events_indexer.sql),
 * which writes the events and moves the cursor in one transaction. A failed
 * page leaves the cursor where it was; the next run fetches it again, and an
 * event already stored is skipped. getDocEvents() reads one document's
 * events back, with whether its history may predate what was indexed.
 * docs/sprint-2/indexer.md has the event shapes and how gaps are reported.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { CONTRACT_ID, RPC_URL, SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import { logError } from "@/lib/log-error";

export type ContractKind = "registry" | "signoff";
export type IndexedContract = { contractId: string; kind: ContractKind };

/** A chain_events row as ingest_chain_events() takes it. */
export type ChainEventRow = {
  event_id: string;
  ledger: number;
  ledger_closed_at: string;
  tx_hash: string;
  kind: "doc" | "workspace" | "signoff" | "unknown";
  action: string | null;
  topic_symbols: (string | null)[];
  topic_xdr: string[];
  value_xdr: string;
  doc_id: string | null;
  workspace_id: string | null;
  decoded: Record<string, string | number> | null;
};

/** Registry always; DoqtriSignoff only once it is deployed (DOQ-59). */
export function indexedContracts(): IndexedContract[] {
  const contracts: IndexedContract[] = [{ contractId: CONTRACT_ID, kind: "registry" }];
  if (SIGNOFF_CONTRACT_ID) contracts.push({ contractId: SIGNOFF_CONTRACT_ID, kind: "signoff" });
  return contracts;
}

function symbol(value: xdr.ScVal): string | null {
  return value.switch().name === "scvSymbol" ? value.sym().toString() : null;
}

function native(value: xdr.ScVal): unknown {
  try {
    return scValToNative(value);
  } catch {
    return undefined;
  }
}

const isString = (value: unknown): value is string => typeof value === "string";

/** Workspace events whose value is (workspace_id, a, b), with what a and b are. */
const WS_TRIPLES: Record<string, [string, string]> = {
  ws_create: ["subject", "caller"],
  admin_add: ["subject", "caller"],
  admin_rm: ["subject", "caller"],
  edit_add: ["subject", "caller"],
  edit_rm: ["subject", "caller"],
  ws_xfer: ["new_owner", "previous_owner"],
  ws_recov: ["new_owner", "previous_owner"],
};

type Decoded = Pick<ChainEventRow, "kind" | "doc_id" | "workspace_id" | "decoded">;
const UNKNOWN: Decoded = { kind: "unknown", doc_id: null, workspace_id: null, decoded: null };

/** contract/src/lib.rs: publish_doc_event, publish_ws_event, set_revoker, assign/unassign_document. */
function decodeRegistry(topic0: string | null, action: string | null, topic: xdr.ScVal[], value: unknown): Decoded {
  if (topic0 === "doqtri" && action && isString(value) && topic.length <= 3) {
    const signer = topic.length === 3 ? native(topic[2]) : null;
    if (topic.length === 3 && !isString(signer)) return UNKNOWN;
    return { kind: "doc", doc_id: value, workspace_id: null, decoded: isString(signer) ? { signer } : null };
  }
  if (topic0 !== "doqtri_ws" || !action) return UNKNOWN;
  if (action === "revoker" && isString(value)) {
    return { kind: "workspace", doc_id: null, workspace_id: null, decoded: { revoker: value } };
  }
  if (!Array.isArray(value) || !value.every(isString)) return UNKNOWN;
  if (action === "assign" && value.length === 3) {
    return { kind: "workspace", doc_id: value[0], workspace_id: value[1], decoded: { owner: value[2] } };
  }
  if (action === "unassign" && value.length === 2) {
    return { kind: "workspace", doc_id: value[0], workspace_id: value[1], decoded: null };
  }
  const names = WS_TRIPLES[action];
  if (names && value.length === 3) {
    return { kind: "workspace", doc_id: null, workspace_id: value[0], decoded: { [names[0]]: value[1], [names[1]]: value[2] } };
  }
  return UNKNOWN;
}

/** The audit page's doc id shape (app/d/[docId]). */
const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * DoqtriSignoff (DOQ-58): topics ("signoff", action, doc_id), value
 * add/remove (reviewer, owner), attest (version, reviewer, note_hash).
 * Another shape stays raw: kind signoff, doc_id null.
 */
function decodeSignoff(action: string | null, topic: xdr.ScVal[], value: unknown): Decoded {
  const raw: Decoded = { ...UNKNOWN, kind: "signoff" };
  const docId = topic.length === 3 ? native(topic[2]) : null;
  if (!isString(docId) || !DOC_ID.test(docId) || !Array.isArray(value)) return raw;
  if ((action === "add" || action === "remove") && value.length === 2 && value.every(isString)) {
    return { kind: "signoff", doc_id: docId, workspace_id: null, decoded: { reviewer: value[0], owner: value[1] } };
  }
  const [version, reviewer, noteHash] = value;
  if (action === "attest" && value.length === 3 && typeof version === "number" && isString(reviewer) && Buffer.isBuffer(noteHash) && noteHash.length === 32) {
    return { kind: "signoff", doc_id: docId, workspace_id: null, decoded: { version, reviewer, note_hash: noteHash.toString("hex") } };
  }
  return raw;
}

/** One RPC event as a row, decoded where its shape is known; raw XDR always kept. */
export function decodeEvent(event: rpc.Api.EventResponse, kind: ContractKind): ChainEventRow {
  const topicSymbols = event.topic.map(symbol);
  const [topic0, action = null] = topicSymbols;
  const decoded =
    kind === "registry"
      ? decodeRegistry(topic0, action, event.topic, native(event.value))
      : topic0 === "signoff"
        ? decodeSignoff(action, event.topic, native(event.value))
        : UNKNOWN;
  return {
    event_id: event.id,
    ledger: event.ledger,
    ledger_closed_at: event.ledgerClosedAt,
    tx_hash: event.txHash,
    action,
    topic_symbols: topicSymbols,
    topic_xdr: event.topic.map((t) => t.toXDR("base64")),
    value_xdr: event.value.toXDR("base64"),
    ...decoded,
  };
}

/**
 * The ledger a getEvents cursor points into: its first part is a TOID,
 * whose top 32 bits are the ledger sequence. Null when it is not one.
 */
export function cursorLedger(cursor: string): number | null {
  const toid = cursor.split("-")[0];
  if (!/^\d+$/.test(toid)) return null;
  return Number(BigInt(toid) >> BigInt(32));
}

export type EventsRpc = Pick<rpc.Server, "getHealth" | "getEvents">;

export type StoredCursor = { cursor: string; lastLedger: number; firstLedgerCovered: number };

export type IngestPage = {
  /** The cursor the page was read from; null on a contract's first page. */
  expectedCursor: string | null;
  cursor: string;
  lastLedger: number;
  /** Set on the first page and after a gap; null keeps the stored one. */
  firstLedgerCovered: number | null;
  events: ChainEventRow[];
};

/** The database side; Supabase in production, an in-memory store in tests. */
export type EventsStore = {
  readCursor(contractId: string): Promise<StoredCursor | null>;
  /** Events newly stored, or null when another run had moved the cursor. */
  ingest(contractId: string, page: IngestPage): Promise<number | null>;
};

export type IndexOptions = {
  pageLimit?: number;
  maxPages?: number;
  /** Stop before a page once Date.now() (or `now()`) reaches this. */
  deadline?: number;
  now?: () => number;
};

export type ContractRun = {
  contractId: string;
  kind: ContractKind;
  stored: number;
  pages: number;
  lastLedger: number | null;
  caughtUp: boolean;
  /** The run restarted at the RPC's oldest ledger: events in between were missed. */
  gap: boolean;
  /** Another run moved the cursor first; this one stopped. */
  superseded: boolean;
};

/**
 * Bounded per run: RPC scans at most 10,000 ledgers per getEvents call, so
 * 20 pages cover about 200,000 ledgers (more than testnet's whole ~121,000
 * window) and the first run catches up in one go.
 */
const PAGE_LIMIT = 200;
const MAX_PAGES = 20;

/**
 * pg_net gives up on the route after 60 s, so a run stops starting pages
 * after 45 s (the cursor is saved per page), and one RPC call waits 10 s at
 * most.
 */
const RUN_BUDGET_MS = 45_000;
const RPC_TIMEOUT_MS = 10_000;

/**
 * The RPC's oldest ledger moves on as ledgers close; start a little inside
 * it so the first request is not refused as out of range (as history.ts).
 */
const OLDEST_LEDGER_MARGIN = 10;

export async function indexContract(
  server: EventsRpc,
  store: EventsStore,
  contract: IndexedContract,
  { pageLimit = PAGE_LIMIT, maxPages = MAX_PAGES, deadline = Infinity, now = Date.now }: IndexOptions = {},
): Promise<ContractRun> {
  const { contractId, kind } = contract;
  const saved = await store.readCursor(contractId);
  const { oldestLedger } = await server.getHealth();
  const startLedger = oldestLedger + OLDEST_LEDGER_MARGIN;
  // Cursor gone from the RPC's window: restart inside it and say so.
  const gap = saved !== null && oldestLedger > saved.lastLedger;
  if (gap) {
    console.warn(
      `[chain/events] ${contractId}: indexed through ledger ${saved.lastLedger}, but the RPC keeps only from ${oldestLedger}; restarting at ${startLedger}, events in between are not indexed`,
    );
  }
  const run: ContractRun = { contractId, kind, stored: 0, pages: 0, lastLedger: saved?.lastLedger ?? null, caughtUp: false, gap, superseded: false };
  let expected = saved?.cursor ?? null;
  let firstLedgerCovered = saved && !gap ? null : startLedger;
  let from = saved && !gap ? saved.cursor : null;
  const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: [contractId] }];

  while (run.pages < maxPages && now() < deadline) {
    const page = from
      ? await server.getEvents({ cursor: from, filters, limit: pageLimit })
      : await server.getEvents({ startLedger, filters, limit: pageLimit });
    run.pages++;
    const pageLedger = page.cursor ? cursorLedger(page.cursor) : null;
    if (pageLedger === null) throw new Error(`getEvents returned an unreadable cursor ${JSON.stringify(page.cursor)}`);
    const lastLedger = Math.min(pageLedger, page.latestLedger);
    // Current RPCs leave the flag out (successful calls only); only an explicit false marks a failed call.
    const events = page.events.filter((e) => e.inSuccessfulContractCall !== false).map((e) => decodeEvent(e, kind));
    for (const e of events) {
      if (e.kind === "unknown") console.warn(`[chain/events] ${contractId}: event at ledger ${e.ledger} has an unknown shape, stored raw`);
    }
    const stored = await store.ingest(contractId, { expectedCursor: expected, cursor: page.cursor, lastLedger, firstLedgerCovered, events });
    if (stored === null) {
      run.superseded = true;
      break;
    }
    run.stored += stored;
    run.lastLedger = lastLedger;
    const stuck = page.cursor === from;
    expected = from = page.cursor;
    firstLedgerCovered = null;
    if (page.events.length < pageLimit && lastLedger >= page.latestLedger) {
      run.caughtUp = true;
      break;
    }
    if (stuck) break;
  }
  return run;
}

export function supabaseEventsStore(admin: SupabaseClient): EventsStore {
  return {
    async readCursor(contractId) {
      const { data, error } = await admin
        .from("chain_event_cursors")
        .select("cursor, last_ledger, first_ledger_covered")
        .eq("contract_id", contractId)
        .maybeSingle();
      if (error) throw new Error(`chain_event_cursors: ${error.message}`);
      return data ? { cursor: data.cursor, lastLedger: data.last_ledger, firstLedgerCovered: data.first_ledger_covered } : null;
    },
    async ingest(contractId, page) {
      const { data, error } = await admin.rpc("ingest_chain_events", {
        p_contract_id: contractId,
        p_expected_cursor: page.expectedCursor,
        p_cursor: page.cursor,
        p_last_ledger: page.lastLedger,
        p_first_ledger_covered: page.firstLedgerCovered,
        p_events: page.events,
      });
      if (error) throw new Error(`ingest_chain_events: ${error.message}`);
      return typeof data === "number" ? data : null;
    },
  };
}

/**
 * One run over every indexed contract. A contract that fails is logged and
 * reported as `{ error }`, and the others still run; it never throws for one.
 */
function rpcServer(): EventsRpc {
  const server = new rpc.Server(RPC_URL);
  // rpc.Server ignores its own `timeout` option; its HTTP client honours this.
  server.httpClient.defaults.timeout = RPC_TIMEOUT_MS;
  return server;
}

export async function runEventsIndexer(
  admin: SupabaseClient,
  {
    server = rpcServer(),
    store = supabaseEventsStore(admin),
    contracts = indexedContracts(),
    now = Date.now,
    deadline = now() + RUN_BUDGET_MS,
    ...options
  }: IndexOptions & {
    server?: EventsRpc;
    store?: EventsStore;
    contracts?: IndexedContract[];
  } = {},
): Promise<(ContractRun | { contractId: string; kind: ContractKind; error: string })[]> {
  const runs = [];
  for (const contract of contracts) {
    try {
      runs.push(await indexContract(server, store, contract, { ...options, now, deadline }));
    } catch (error) {
      logError(`[chain/events] ${contract.contractId} not indexed`, error);
      runs.push({ ...contract, error: "not indexed" });
    }
  }
  return runs;
}

export type DocChainEvent = Pick<ChainEventRow, "event_id" | "ledger" | "ledger_closed_at" | "tx_hash" | "kind" | "action" | "doc_id" | "workspace_id" | "decoded">;

export type DocEvents = {
  /** Oldest first, at most DOC_EVENTS_PAGE; see `truncated`. */
  events: DocChainEvent[];
  /** First ledger of the unbroken indexed run; null before the indexer has run. */
  firstLedgerCovered: number | null;
  /**
   * Indexed through this ledger; later events are not here yet. Compare it
   * with the RPC's latest ledger to judge how stale the copy is.
   */
  lastLedger: number | null;
  /** When the indexer last moved the cursor (ISO), or null. */
  updatedAt: string | null;
  /**
   * False whenever the document's history may predate firstLedgerCovered,
   * or an event of an unknown shape was stored since its register event.
   */
  complete: boolean;
  /** More events follow: ask again with afterLedger = the last event's ledger. */
  truncated: boolean;
};

/** chain_doc_events() returns at most this many events per call. */
export const DOC_EVENTS_PAGE = 500;

/**
 * One document's indexed events, oldest first, through chain_doc_events()
 * (callable by anon too): the registry's by default, or another indexed
 * contract's (the audit page's sign-offs read SIGNOFF_CONTRACT_ID's, DOQ-62).
 * Null for a malformed doc id. `afterLedger` pages: only events after that
 * ledger.
 */
export async function getDocEvents(
  client: SupabaseClient,
  docId: string,
  afterLedger?: number,
  contractId: string = CONTRACT_ID,
): Promise<DocEvents | null> {
  const { data, error } = await client.rpc("chain_doc_events", {
    p_contract_id: contractId,
    p_doc_id: docId,
    p_after_ledger: afterLedger ?? null,
  });
  if (error) throw new Error(`chain_doc_events: ${error.message}`);
  if (!data) return null;
  return {
    events: data.events,
    firstLedgerCovered: data.first_ledger_covered,
    lastLedger: data.last_ledger,
    updatedAt: data.updated_at,
    complete: data.complete === true,
    truncated: data.truncated === true,
  };
}
