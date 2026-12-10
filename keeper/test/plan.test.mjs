import { describe, expect, it } from "vitest";
import { LEDGERS_PER_DAY, batches, blockingArchived, quietWhenArchived, classify, daysToLedgers, findAlerts, inspectRows, selectForExtend, selectForRestore, runCapStroops, summarize, summarizeByRole } from "../src/plan.mjs";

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

describe("findAlerts", () => {
  const rows = inspectRows(
    [
      { id: "soon", label: "Doc(a)", contract: "C1", role: "registry", durability: "persistent" },
      { id: "done", label: "Doc(b)", contract: "C1", role: "registry", durability: "persistent" },
      { id: "far", label: "Doc(c)", contract: "C1", role: "registry", durability: "persistent" },
      { id: "gone", label: "Reviewers(a)", contract: "C2", role: "signoff", durability: "persistent" },
      { id: "inst", label: "instance", contract: "C3", role: "wallet", durability: "persistent" },
      { id: "node", label: "Node(a, n)", contract: "C1", role: "registry", durability: "persistent" },
    ],
    new Map([
      ["soon", { liveUntil: L + daysToLedgers(3) }],
      ["done", { liveUntil: L + daysToLedgers(2) }],
      ["far", { liveUntil: L + daysToLedgers(60) }],
      ["gone", { liveUntil: 0 }],
    ]),
    L,
    T,
  );

  it("flags archived, near-expiry not extended and a missing instance; not extended or far entries", () => {
    const alerts = findAlerts(rows, { alertLedgers: daysToLedgers(7), extended: new Set(["done"]) });
    expect(alerts.map((a) => [a.key, a.reason])).toEqual([
      ["inst", "missing from RPC"],
      ["gone", "archived: run restore"],
      ["soon", "near expiry, not extended"],
    ]);
    expect(alerts[2]).toMatchObject({ role: "registry", daysLeft: 3 });
  });

  it("flags everything near expiry on a dry run, where nothing is extended", () => {
    const alerts = findAlerts(rows, { alertLedgers: daysToLedgers(7) });
    expect(alerts.map((a) => a.key)).toContain("done");
  });
});

describe("summarizeByRole", () => {
  it("counts per role and gives the fewest ledgers left before and after", () => {
    const rows = inspectRows(
      [
        { id: "a", label: "A", contract: "C1", role: "registry", durability: "persistent" },
        { id: "b", label: "B", contract: "C1", role: "registry", durability: "persistent" },
        { id: "w", label: "instance", contract: "C9", role: "wallet", durability: "persistent" },
      ],
      new Map([
        ["a", { liveUntil: L + daysToLedgers(5) }],
        ["b", { liveUntil: L + daysToLedgers(40) }],
        ["w", { liveUntil: L + daysToLedgers(10) }],
      ]),
      L,
      T,
    );
    const by = summarizeByRole(rows, { extended: new Set(["a"]), extendToLedgers: daysToLedgers(90) });
    expect(by.registry).toMatchObject({ checked: 2, expiring: 1, live: 1, extended: 1, minLedgersLeft: daysToLedgers(5), minLedgersLeftAfter: daysToLedgers(40) });
    expect(by.wallet).toMatchObject({ checked: 1, expiring: 1, extended: 0, minLedgersLeftAfter: daysToLedgers(10) });
  });
});

describe("runCapStroops", () => {
  it("is the run cap without a daily cap", () => {
    expect(runCapStroops({ maxFeeXlm: 25 })).toEqual({ capStroops: 250_000_000, limitedBy: "run" });
  });

  it("is what is left of the daily cap when that is lower", () => {
    expect(runCapStroops({ maxFeeXlm: 25, dailyCapXlm: 30, spent24hStroops: 200_000_000 })).toEqual({ capStroops: 100_000_000, limitedBy: "daily" });
    expect(runCapStroops({ maxFeeXlm: 25, dailyCapXlm: 30, spent24hStroops: 10 })).toEqual({ capStroops: 250_000_000, limitedBy: "run" });
  });

  it("is 0 once the day's budget is spent, never negative", () => {
    expect(runCapStroops({ maxFeeXlm: 25, dailyCapXlm: 30, spent24hStroops: 400_000_000 }).capStroops).toBe(0);
  });

  it("falls back to the run cap, and says so, when the 24-hour spend is unknown", () => {
    expect(runCapStroops({ maxFeeXlm: 25, dailyCapXlm: 30 })).toMatchObject({ capStroops: 250_000_000, note: expect.stringMatching(/run cap only/) });
  });
});

describe("archived wallets", () => {
  const rows = inspectRows(
    [
      { id: "w-inst", label: "instance", contract: "CW", role: "wallet", durability: "persistent" },
      { id: "w-code", label: "code 1b5f4534a76322da…", contract: null, role: "wallet", durability: "persistent" },
      { id: "p-rule", label: "Rule(CW, 0)", contract: "CP", role: "threshold-policy", durability: "persistent" },
      { id: "p-inst", label: "instance", contract: "CP", role: "threshold-policy", durability: "persistent" },
      { id: "ff-inst", label: "instance", contract: "CF", role: "fee-forwarder", durability: "persistent" },
    ],
    new Map(["w-inst", "w-code", "p-rule", "p-inst", "ff-inst"].map((id) => [id, { liveUntil: 0 }])),
    L,
    T,
  );

  it("alert and block by default", () => {
    expect(blockingArchived(rows)).toBe(5);
    expect(findAlerts(rows, { alertLedgers: 0 })).toHaveLength(5);
  });

  it("with --report-archived-wallets, only wallet entries go quiet; shared and Doqtri contracts still block", () => {
    expect(rows.filter(quietWhenArchived).map((r) => r.key)).toEqual(["w-inst", "w-code", "p-rule"]);
    expect(blockingArchived(rows, { reportArchivedWallets: true })).toBe(2);
    expect(findAlerts(rows, { alertLedgers: 0, reportArchivedWallets: true }).map((a) => a.key).sort()).toEqual(["ff-inst", "p-inst"]);
  });
});
