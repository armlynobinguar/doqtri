// The job summary's Markdown: no network.
import { describe, expect, it } from "vitest";
import { headline, markdownSummary } from "../src/summary.mjs";

const record = {
  network: "testnet",
  command: "extend",
  dryRun: false,
  trigger: "schedule",
  exitCode: 0,
  latestLedger: 6_100_000,
  counts: { inspected: 1200, extended: 40, planned: 40 },
  byRole: {
    registry: { checked: 1100, expiring: 30, archived: 0, missing: 0, extended: 30, minLedgersLeft: 17280 * 12, minLedgersLeftAfter: 17280 * 31 },
    wallet: { checked: 6, expiring: 2, archived: 0, missing: 0, extended: 2, minLedgersLeft: 17280 * 3, minLedgersLeftAfter: 17280 * 90 },
  },
  wallets: { candidates: 9, found: 3 },
  feeStroops: 12_345_678,
  capStroops: 250_000_000,
  capLimitedBy: "run",
  alerts: [],
  alertCount: 0,
  failed: [],
  transactions: [{ hash: "abc", ok: true, entries: 20, fee: 6_000_000 }],
};

describe("markdownSummary", () => {
  it("leads with what happened and tabulates each contract and wallet type", () => {
    expect(headline(record)).toBe("Keeper extend on testnet: 1200 entries checked, 40 extended");
    const md = markdownSummary(record);
    expect(md).toMatch(/\| registry \| 1100 \| 30 \| 0 \| 0 \| 30 \| 12\.0 d \| 31\.0 d \|/);
    expect(md).toMatch(/\| wallet \| 6 \| 2 /);
    expect(md).toMatch(/fees 1\.2346 XLM · cap 25\.0000 XLM/);
    expect(md).toMatch(/3 kept of 9/);
    expect(md).toMatch(/`abc` ok, 20 entries/);
    expect(md).not.toMatch(/⚠️/);
  });

  it("marks a dry run and lists what needs attention", () => {
    const dry = {
      ...record,
      dryRun: true,
      exitCode: 4,
      alertCount: 1,
      alerts: [{ label: "Doc(a|b)", role: "registry", status: "expiring", ledgersLeft: 17280 * 2, reason: "near expiry, not extended" }],
      transactions: [],
    };
    const md = markdownSummary(dry);
    expect(md).toMatch(/^## ⚠️ Keeper dry run on testnet: 1200 entries checked, 40 would be extended · 1 need attention/);
    expect(md).toMatch(/estimated resource fee/);
    expect(md).toMatch(/\| Doc\(a\\\|b\) \| registry \| expiring \| 2\.0 d \| near expiry, not extended \|/);
  });

  it("says when the run failed", () => {
    expect(headline({ ...record, error: "RPC unreachable" })).toBe("Keeper run failed: RPC unreachable");
  });
});
