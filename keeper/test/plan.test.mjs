import { describe, expect, it } from "vitest";
import { LEDGERS_PER_DAY, batches, classify, daysToLedgers, inspectRows, selectForExtend, selectForRestore, summarize } from "../src/plan.mjs";

const T = daysToLedgers(30);
const L = 1_000_000;

describe("classify", () => {
  it("draws the line at the threshold, inclusive", () => {
    expect(classify(null, L, T)).toBe("missing");
    expect(classify(undefined, L, T)).toBe("missing");
    expect(classify(0, L, T)).toBe("archived");
    expect(classify(L - 1, L, T)).toBe("archived");
    expect(classify(L, L, T)).toBe("expiring");
    expect(classify(L + T, L, T)).toBe("expiring");
    expect(classify(L + T + 1, L, T)).toBe("live");
  });
});

const entry = (id, durability = "persistent") => ({ id, label: id, contract: "C", durability });
const reads = new Map([
  ["live", { liveUntil: L + daysToLedgers(60) }],
  ["soon", { liveUntil: L + daysToLedgers(10) }],
  ["gone", { liveUntil: 0 }],
  ["tmp", { liveUntil: L - 5 }],
]);
const rows = inspectRows([entry("live"), entry("soon"), entry("gone"), entry("tmp", "temporary"), entry("none")], reads, L, T);

describe("inspectRows", () => {
  it("reports ledgers and days left per entry", () => {
    const soon = rows.find((r) => r.key === "soon");
    expect(soon).toMatchObject({ status: "expiring", ledgersLeft: 10 * LEDGERS_PER_DAY, daysLeft: 10, liveUntilLedgerSeq: L + 172800 });
    expect(rows.find((r) => r.key === "gone")).toMatchObject({ status: "archived", ledgersLeft: 0 });
    expect(rows.find((r) => r.key === "none")).toMatchObject({ status: "missing", ledgersLeft: null, daysLeft: null });
  });
});

describe("selectForExtend", () => {
  it("extends only live entries inside the threshold", () => {
    const { selected, skipped } = selectForExtend(rows);
    expect(selected.map((r) => r.key)).toEqual(["soon"]);
    expect(Object.fromEntries(skipped.map((r) => [r.key, r.reason]))).toEqual({
      live: "above threshold",
      gone: "archived: run restore",
      tmp: "archived: run restore",
      none: "missing",
    });
  });
});

describe("selectForRestore", () => {
  it("restores archived persistent entries and reports temporary and missing ones", () => {
    const { selected, unrestorable, skipped } = selectForRestore(rows);
    expect(selected.map((r) => r.key)).toEqual(["gone"]);
    expect(unrestorable).toEqual([
      expect.objectContaining({ key: "tmp", reason: "temporary entries cannot be restored" }),
      expect.objectContaining({ key: "none", reason: "not served by RPC" }),
    ]);
    expect(skipped.map((r) => r.key)).toEqual(["live", "soon"]);
  });
});

describe("batches", () => {
  it("splits into chunks of at most size", () => {
    expect(batches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(batches([], 20)).toEqual([]);
    expect(() => batches([1], 0)).toThrow();
    expect(() => batches([1], 1.5)).toThrow();
  });
});

describe("summarize", () => {
  const results = [
    { keys: ["a", "b"], ok: true, hash: "h1", fee: 100 },
    { keys: ["c"], ok: false, hash: "h2", error: "transaction FAILED", fee: 50 },
    { keys: ["d"], ok: false, error: "simulation failed: x" },
    { keys: ["e", "f"], ok: false, unconfirmed: true, hash: "h3", error: "unconfirmed, check h3", fee: 30 },
    { keys: ["g"], ok: false, aborted: true, error: "fee cap reached: batch not sent", fee: 999 },
  ];

  it("counts extended, skipped and failed with tx hashes", () => {
    const r = summarize({ command: "extend", network: "testnet", latestLedger: L, dryRun: false, rows, skipped: [1, 2], results });
    expect(r.counts).toMatchObject({ inspected: 5, live: 1, expiring: 1, archived: 2, missing: 1, extended: 2, planned: 7, skipped: 2, failed: 3, unconfirmed: 2 });
    expect(r.transactions).toEqual([
      { hash: "h1", ok: true, entries: 2, fee: 100 },
      { hash: "h2", ok: false, entries: 1, fee: 50 },
      { hash: "h3", ok: false, unconfirmed: true, entries: 2, fee: 30 },
    ]);
    expect(r.failed).toEqual([
      { key: "c", error: "transaction FAILED", hash: "h2" },
      { key: "d", error: "simulation failed: x", hash: null },
      { key: "g", error: "fee cap reached: batch not sent", hash: null },
    ]);
    expect(r.unconfirmed).toEqual([{ hash: "h3", entries: 2 }]);
    expect(r.feeStroops).toBe(180); // the aborted batch was never sent
  });

  it("dry runs plan but extend nothing; inspect has no action counts", () => {
    const dry = summarize({ command: "restore", network: "testnet", latestLedger: L, dryRun: true, rows, results: [{ keys: ["gone"], ok: true, fee: 7 }] });
    expect(dry.counts).toMatchObject({ restored: 0, planned: 1, failed: 0 });
    expect(dry.transactions).toEqual([]);
    const ins = summarize({ command: "inspect", network: "testnet", latestLedger: L, dryRun: true, rows });
    expect(ins.counts).toEqual({ inspected: 5, live: 1, expiring: 1, archived: 2, missing: 1 });
  });
});

describe("selectForExtend ordering", () => {
  it("puts the entries with the fewest ledgers left first", () => {
    const rows = inspectRows(
      [
        { id: "a", label: "A", contract: "C", role: "registry", durability: "persistent" },
        { id: "b", label: "B", contract: "C", role: "wallet", durability: "persistent" },
        { id: "c", label: "C", contract: "C", role: "signoff", durability: "persistent" },
      ],
      new Map([
        ["a", { liveUntil: 1_000 + 20 * LEDGERS_PER_DAY }],
        ["b", { liveUntil: 1_000 + 2 * LEDGERS_PER_DAY }],
        ["c", { liveUntil: 1_000 + 10 * LEDGERS_PER_DAY }],
      ]),
      1_000,
      30 * LEDGERS_PER_DAY,
    );
    expect(selectForExtend(rows).selected.map((r) => r.key)).toEqual(["b", "c", "a"]);
    expect(rows[1].role).toBe("wallet");
  });
});
