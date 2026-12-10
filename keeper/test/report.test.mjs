// The stored run record and the app calls, against stand-in fetches: no network.
import { describe, expect, it } from "vitest";
import { RECORD_LIMITS, fetchAppContext, postRunRecord, runRecord } from "../src/report.mjs";

const row = (key, role, ledgersLeft, status = "expiring") => ({ key, label: key, role, contract: "C1", ledgersLeft, status, daysLeft: ledgersLeft / 17280 });
const report = {
  network: "testnet",
  command: "extend",
  dryRun: false,
  latestLedger: 100,
  counts: { inspected: 3 },
  feeStroops: 1234,
  capStroops: 250_000_000,
  capLimitedBy: "run",
  byRole: { registry: { minLedgersLeftAfter: 1_555_200 }, wallet: { minLedgersLeftAfter: 50_000 } },
  wallets: { candidates: 4, found: ["Ca", "Cb"] },
  alerts: [{ key: "k", label: "Doc(x)", role: "registry", contract: "C1", status: "expiring", ledgersLeft: 10, daysLeft: 0, reason: "near expiry, not extended" }],
  failed: [],
  transactions: [{ hash: "h", ok: true, entries: 2, fee: 1234 }],
  operator: "GOP",
  rows: [row("a", "registry", 30), row("b", "wallet", 50_000), row("c", "signoff", 0, "archived")],
};

describe("runRecord", () => {
  it("keeps counts, fees, roles and alerts, and the nearest entries after the run", () => {
    const rec = runRecord(report, { trigger: "schedule", startedAt: "s", finishedAt: "f", exitCode: 0, extendToLedgers: 1_555_200, extended: new Set(["a"]) });
    expect(rec).toMatchObject({ network: "testnet", trigger: "schedule", exitCode: 0, feeStroops: 1234, minLedgersLeftAfter: 50_000, alertCount: 1 });
    expect(rec.wallets).toEqual({ candidates: 4, found: 2 });
    expect(rec.nearest.map((n) => [n.label, n.ledgersLeftAfter, n.extended])).toEqual([
      ["b", 50_000, false],
      ["a", 1_555_200, true],
    ]);
    expect(rec).not.toHaveProperty("rows");
  });

  it("caps the alerts it stores but keeps their count", () => {
    const many = Array.from({ length: RECORD_LIMITS.alerts + 5 }, (_, i) => ({ ...report.alerts[0], label: `Doc(${i})` }));
    const rec = runRecord({ ...report, alerts: many }, { startedAt: "s", finishedAt: "f", exitCode: 4 });
    expect(rec.alerts).toHaveLength(RECORD_LIMITS.alerts);
    expect(rec.alertCount).toBe(RECORD_LIMITS.alerts + 5);
  });
});

describe("app calls", () => {
  it("reads wallets and the 24-hour spend with the bearer token", async () => {
    let seen;
    const fetchImpl = async (url, init) => {
      seen = { url, auth: init.headers.authorization };
      return { ok: true, json: async () => ({ wallets: ["C1", 7], spent24hStroops: 99 }) };
    };
    expect(await fetchAppContext("https://app.example/", "tok", "testnet", fetchImpl)).toEqual({ wallets: ["C1"], spent24hStroops: 99 });
    expect(seen).toEqual({ url: "https://app.example/api/ops/keeper?network=testnet", auth: "Bearer tok" });
  });

  it("throws on a refused or malformed context answer", async () => {
    await expect(fetchAppContext("https://a", "t", "testnet", async () => ({ ok: false, status: 401 }))).rejects.toThrow(/401/);
    await expect(fetchAppContext("https://a", "t", "testnet", async () => ({ ok: true, json: async () => ({}) }))).rejects.toThrow(/no wallets/);
  });

  it("posts the record and reports failures without throwing", async () => {
    let body;
    const ok = await postRunRecord("https://a", "t", { x: 1 }, async (url, init) => ((body = init.body), { ok: true, status: 201 }));
    expect(ok).toEqual({ ok: true, status: 201 });
    expect(JSON.parse(body)).toEqual({ x: 1 });
    expect(await postRunRecord("https://a", "t", {}, async () => ({ ok: false, status: 500 }))).toMatchObject({ ok: false, status: 500 });
    expect(await postRunRecord("https://a", "t", {}, async () => Promise.reject(new Error("down\nmore")))).toEqual({ ok: false, error: "down" });
  });
});
