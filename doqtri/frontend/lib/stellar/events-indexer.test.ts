import { afterEach, describe, expect, it, vi } from "vitest";
import { Address, Keypair, nativeToScVal, xdr, type rpc } from "@stellar/stellar-sdk";
import {
  cursorLedger,
  decodeEvent,
  indexContract,
  runEventsIndexer,
  type EventsRpc,
  type EventsStore,
  type IngestPage,
  type StoredCursor,
} from "./events-indexer";

const REGISTRY = "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ";
const SIGNOFF = "CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2";
const A = Keypair.random().publicKey();
const B = Keypair.random().publicKey();

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const str = (s: string) => nativeToScVal(s);
const addr = (a: string) => new Address(a).toScVal();
const vec = (...items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);

/** A getEvents cursor at the end of `ledger`, as RPC returns them. */
const cursorAt = (ledger: number) => `${(BigInt(ledger) << BigInt(32)).toString().padStart(19, "0")}-4294967295`;

let seq = 0;
function event(topic: xdr.ScVal[], value: xdr.ScVal, ledger = 100, ok = true): rpc.Api.EventResponse {
  seq++;
  return {
    id: `${(BigInt(ledger) << BigInt(32)).toString().padStart(19, "0")}-${String(seq).padStart(10, "0")}`,
    type: "contract",
    ledger,
    ledgerClosedAt: "2026-12-01T00:00:00Z",
    transactionIndex: 1,
    operationIndex: 0,
    inSuccessfulContractCall: ok,
    txHash: "ab".repeat(32),
    topic,
    value,
  };
}

describe("decodeEvent: registry", () => {
  it.each(["register", "update", "node"])("owner-only %s: two topics, value doc_id", (action) => {
    const row = decodeEvent(event([sym("doqtri"), sym(action)], str("doc-1")), "registry");
    expect(row).toMatchObject({ kind: "doc", action, doc_id: "doc-1", workspace_id: null, decoded: null, topic_symbols: ["doqtri", action] });
    expect(xdr.ScVal.fromXDR(row.value_xdr, "base64").str().toString()).toBe("doc-1");
    expect(row.topic_xdr).toHaveLength(2);
  });

  it("*_as calls: the signer is the third topic", () => {
    const row = decodeEvent(event([sym("doqtri"), sym("update"), addr(A)], str("doc-1")), "registry");
    expect(row).toMatchObject({ kind: "doc", action: "update", doc_id: "doc-1", decoded: { signer: A }, topic_symbols: ["doqtri", "update", null] });
  });

  it.each(["ws_create", "admin_add", "admin_rm", "edit_add", "edit_rm"])("workspace %s: (workspace_id, subject, caller)", (action) => {
    const row = decodeEvent(event([sym("doqtri_ws"), sym(action)], vec(str("ws-1"), addr(A), addr(B))), "registry");
    expect(row).toMatchObject({ kind: "workspace", action, doc_id: null, workspace_id: "ws-1", decoded: { subject: A, caller: B } });
  });

  it.each(["ws_xfer", "ws_recov"])("workspace %s: (workspace_id, new_owner, previous_owner)", (action) => {
    const row = decodeEvent(event([sym("doqtri_ws"), sym(action)], vec(str("ws-1"), addr(A), addr(B))), "registry");
    expect(row).toMatchObject({ kind: "workspace", workspace_id: "ws-1", decoded: { new_owner: A, previous_owner: B } });
  });

  it("assign: (doc_id, workspace_id, owner)", () => {
    const row = decodeEvent(event([sym("doqtri_ws"), sym("assign")], vec(str("doc-1"), str("ws-1"), addr(A))), "registry");
    expect(row).toMatchObject({ kind: "workspace", action: "assign", doc_id: "doc-1", workspace_id: "ws-1", decoded: { owner: A } });
  });

  it("unassign: (doc_id, workspace_id)", () => {
    const row = decodeEvent(event([sym("doqtri_ws"), sym("unassign")], vec(str("doc-1"), str("ws-1"))), "registry");
    expect(row).toMatchObject({ kind: "workspace", action: "unassign", doc_id: "doc-1", workspace_id: "ws-1", decoded: null });
  });

  it("revoker: value is the address", () => {
    const row = decodeEvent(event([sym("doqtri_ws"), sym("revoker")], addr(A)), "registry");
    expect(row).toMatchObject({ kind: "workspace", action: "revoker", decoded: { revoker: A } });
  });

  it("an unexpected shape is stored raw as unknown, never guessed", () => {
    expect(decodeEvent(event([sym("doqtri"), sym("update")], nativeToScVal(7, { type: "u32" })), "registry")).toMatchObject({ kind: "unknown", doc_id: null });
    expect(decodeEvent(event([sym("doqtri_ws"), sym("assign")], vec(str("doc-1"))), "registry")).toMatchObject({ kind: "unknown", doc_id: null });
    expect(decodeEvent(event([sym("other")], str("x")), "registry")).toMatchObject({ kind: "unknown", action: null });
  });
});

describe("decodeEvent: signoff", () => {
  it("keeps topics and raw XDR only", () => {
    const row = decodeEvent(event([sym("signoff"), sym("signed"), addr(A)], vec(str("doc-1"), str("h0"))), "signoff");
    expect(row).toMatchObject({ kind: "signoff", action: "signed", doc_id: null, workspace_id: null, decoded: null, topic_symbols: ["signoff", "signed", null] });
    expect(row.topic_xdr).toHaveLength(3);
  });

  it("does not read registry shapes from the signoff contract", () => {
    expect(decodeEvent(event([sym("doqtri"), sym("update")], str("doc-1")), "signoff")).toMatchObject({ kind: "unknown", doc_id: null });
  });
});

it("cursorLedger reads the TOID's ledger", () => {
  expect(cursorLedger(cursorAt(6009214))).toBe(6009214);
  expect(cursorLedger("0025508764253683711-4294967295")).toBe(5939221);
  expect(cursorLedger("nonsense")).toBeNull();
});

/** ingest_chain_events() in memory: idempotent on event_id, cursor moves only from the expected one. */
function memoryStore(initial?: StoredCursor) {
  const cursors = new Map<string, StoredCursor>(initial ? [[REGISTRY, initial]] : []);
  const events = new Map<string, unknown>();
  const pages: IngestPage[] = [];
  const store: EventsStore = {
    async readCursor(id) {
      return cursors.get(id) ?? null;
    },
    async ingest(id, page) {
      pages.push(page);
      const current = cursors.get(id) ?? null;
      if ((current?.cursor ?? null) !== page.expectedCursor) return null;
      cursors.set(id, {
        cursor: page.cursor,
        lastLedger: page.lastLedger,
        firstLedgerCovered: page.firstLedgerCovered ?? current!.firstLedgerCovered,
      });
      let n = 0;
      for (const e of page.events) {
        if (events.has(e.event_id)) continue;
        events.set(e.event_id, e);
        n++;
      }
      return n;
    },
  };
  return { store, cursors, events, pages };
}

type Page = { events: rpc.Api.EventResponse[]; cursor: string; latestLedger: number };
function fakeRpc(pages: (Page | Error)[], oldestLedger = 50): EventsRpc & { getEvents: ReturnType<typeof vi.fn> } {
  const getEvents = vi.fn(async () => {
    const next = pages.shift();
    if (!next) throw new Error("no more pages");
    if (next instanceof Error) throw next;
    return { ...next, oldestLedger, latestLedgerCloseTime: "", oldestLedgerCloseTime: "" };
  });
  return {
    getHealth: vi.fn(async () => ({ status: "healthy" as const, latestLedger: 500, oldestLedger, ledgerRetentionWindow: 450 })),
    getEvents,
  } as never;
}

const registry = { contractId: REGISTRY, kind: "registry" as const };
const doc = (id: string, ledger: number) => event([sym("doqtri"), sym("update")], str(id), ledger);

describe("indexContract", () => {
  it("first run starts at the oldest retained ledger and records it as covered", async () => {
    const { store, cursors } = memoryStore();
    const server = fakeRpc([{ events: [doc("d1", 60)], cursor: cursorAt(500), latestLedger: 500 }]);
    const run = await indexContract(server, store, registry, 50);
    expect(server.getEvents).toHaveBeenCalledWith({ startLedger: 50, filters: [{ type: "contract", contractIds: [REGISTRY] }], limit: 200 });
    expect(run).toMatchObject({ stored: 1, pages: 1, caughtUp: true, gap: false, lastLedger: 500 });
    expect(cursors.get(REGISTRY)).toEqual({ cursor: cursorAt(500), lastLedger: 500, firstLedgerCovered: 50 });
  });

  it("resumes from the stored cursor and keeps first_ledger_covered", async () => {
    const { store, cursors, pages } = memoryStore({ cursor: cursorAt(300), lastLedger: 300, firstLedgerCovered: 50 });
    const server = fakeRpc([{ events: [doc("d1", 320)], cursor: cursorAt(500), latestLedger: 500 }]);
    await indexContract(server, store, registry, 50);
    expect(server.getEvents).toHaveBeenCalledWith(expect.objectContaining({ cursor: cursorAt(300) }));
    expect(pages[0]).toMatchObject({ expectedCursor: cursorAt(300), firstLedgerCovered: null });
    expect(cursors.get(REGISTRY)?.firstLedgerCovered).toBe(50);
  });

  it("pages through empty 10,000-ledger windows and full pages until caught up", async () => {
    const { store, cursors, events } = memoryStore();
    const full = Array.from({ length: 2 }, (_, i) => doc(`d${i}`, 120));
    const server = fakeRpc([
      { events: [], cursor: cursorAt(100), latestLedger: 500 },
      { events: full, cursor: full[1].id, latestLedger: 500 },
      { events: [doc("d9", 130)], cursor: cursorAt(500), latestLedger: 500 },
    ]);
    const run = await indexContract(server, store, registry, 50, { pageLimit: 2 });
    expect(run).toMatchObject({ pages: 3, stored: 3, caughtUp: true });
    expect(server.getEvents.mock.calls.map(([r]) => ("cursor" in r ? r.cursor : r.startLedger))).toEqual([50, cursorAt(100), full[1].id]);
    expect(events.size).toBe(3);
    expect(cursors.get(REGISTRY)?.cursor).toBe(cursorAt(500));
  });

  it("stops after maxPages without claiming to be caught up", async () => {
    const { store } = memoryStore();
    const server = fakeRpc([
      { events: [], cursor: cursorAt(100), latestLedger: 500 },
      { events: [], cursor: cursorAt(200), latestLedger: 500 },
    ]);
    expect(await indexContract(server, store, registry, 50, { maxPages: 2 })).toMatchObject({ pages: 2, caughtUp: false, lastLedger: 200 });
  });

  it("a re-run over the same events stores nothing twice", async () => {
    const { store, events } = memoryStore();
    const e = doc("d1", 60);
    await indexContract(fakeRpc([{ events: [e], cursor: cursorAt(500), latestLedger: 500 }]), store, registry, 50);
    const again = await indexContract(fakeRpc([{ events: [e], cursor: cursorAt(510), latestLedger: 510 }]), store, registry, 50);
    expect(again.stored).toBe(0);
    expect(events.size).toBe(1);
  });

  it("an RPC error leaves the cursor where the last stored page put it", async () => {
    const { store, cursors } = memoryStore({ cursor: cursorAt(300), lastLedger: 300, firstLedgerCovered: 50 });
    const server = fakeRpc([{ events: [], cursor: cursorAt(310), latestLedger: 500 }, new Error("503")]);
    await expect(indexContract(server, store, registry, 50)).rejects.toThrow("503");
    expect(cursors.get(REGISTRY)).toEqual({ cursor: cursorAt(310), lastLedger: 310, firstLedgerCovered: 50 });

    const failsFirst = memoryStore({ cursor: cursorAt(300), lastLedger: 300, firstLedgerCovered: 50 });
    await expect(indexContract(fakeRpc([new Error("503")]), failsFirst.store, registry, 50)).rejects.toThrow("503");
    expect(failsFirst.cursors.get(REGISTRY)?.cursor).toBe(cursorAt(300));
  });

  it("skips events from failed contract calls", async () => {
    const { store, events } = memoryStore();
    await indexContract(fakeRpc([{ events: [event([sym("doqtri"), sym("update")], str("d1"), 60, false)], cursor: cursorAt(500), latestLedger: 500 }]), store, registry, 50);
    expect(events.size).toBe(0);
  });

  it("restarts at the oldest ledger after a gap and moves first_ledger_covered up", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { store, cursors, pages } = memoryStore({ cursor: cursorAt(40), lastLedger: 40, firstLedgerCovered: 10 });
    const server = fakeRpc([
      { events: [], cursor: cursorAt(200), latestLedger: 500 },
      { events: [], cursor: cursorAt(500), latestLedger: 500 },
    ]);
    const run = await indexContract(server, store, registry, 80);
    expect(run.gap).toBe(true);
    expect(server.getEvents.mock.calls.map(([r]) => ("cursor" in r ? r.cursor : r.startLedger))).toEqual([80, cursorAt(200)]);
    expect(pages[0]).toMatchObject({ expectedCursor: cursorAt(40), firstLedgerCovered: 80 });
    expect(cursors.get(REGISTRY)).toEqual({ cursor: cursorAt(500), lastLedger: 500, firstLedgerCovered: 80 });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/not indexed/));
    warn.mockRestore();
  });

  it("stops when another run moved the cursor first", async () => {
    const { store, cursors } = memoryStore({ cursor: cursorAt(300), lastLedger: 300, firstLedgerCovered: 50 });
    const server = fakeRpc([{ events: [doc("d1", 320)], cursor: cursorAt(400), latestLedger: 500 }]);
    const readCursor = store.readCursor;
    store.readCursor = async (id) => {
      const saved = await readCursor(id);
      cursors.set(REGISTRY, { cursor: cursorAt(350), lastLedger: 350, firstLedgerCovered: 50 });
      return saved;
    };
    expect(await indexContract(server, store, registry, 50)).toMatchObject({ superseded: true, stored: 0 });
    expect(cursors.get(REGISTRY)?.cursor).toBe(cursorAt(350));
  });
});

describe("runEventsIndexer", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("indexes only the registry while NEXT_PUBLIC_SIGNOFF_CONTRACT_ID is unset", async () => {
    vi.stubEnv("NEXT_PUBLIC_SIGNOFF_CONTRACT_ID", "");
    vi.resetModules();
    const { indexedContracts } = await import("./events-indexer");
    expect(indexedContracts().map((c) => c.kind)).toEqual(["registry"]);
  });

  it("adds the signoff contract once it is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_SIGNOFF_CONTRACT_ID", SIGNOFF);
    vi.resetModules();
    const { indexedContracts } = await import("./events-indexer");
    expect(indexedContracts()).toEqual([expect.objectContaining({ kind: "registry" }), { contractId: SIGNOFF, kind: "signoff" }]);
  });

  it("a contract that fails is reported and the next still runs", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { store } = memoryStore();
    const server = fakeRpc([new Error("boom"), { events: [], cursor: cursorAt(500), latestLedger: 500 }]);
    const runs = await runEventsIndexer({} as never, {
      server,
      store,
      contracts: [registry, { contractId: SIGNOFF, kind: "signoff" }],
    });
    expect(runs).toEqual([
      { contractId: REGISTRY, kind: "registry", error: "not indexed" },
      expect.objectContaining({ contractId: SIGNOFF, caughtUp: true }),
    ]);
    error.mockRestore();
  });
});
