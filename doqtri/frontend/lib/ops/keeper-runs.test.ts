import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { keeperContext, parseKeeperRecord, readKeeperRuns, statusOfExit } from "@/lib/ops/keeper-runs";

const record = {
  network: "testnet",
  command: "extend",
  dryRun: false,
  trigger: "schedule",
  startedAt: "2026-12-10T04:17:00.000Z",
  finishedAt: "2026-12-10T04:21:00.000Z",
  exitCode: 0,
  latestLedger: 6_172_886,
  counts: { inspected: 1300, extended: 40, planned: 40, failed: 0 },
  byRole: { registry: { checked: 1100, extended: 30, minLedgersLeftAfter: 600_000 } },
  minLedgersLeftAfter: 82_000,
  feeStroops: 12_345,
  capStroops: 250_000_000,
  wallets: { candidates: 9, found: 4 },
  alerts: [],
  alertCount: 0,
  failed: [],
  transactions: [{ hash: "a".repeat(64), ok: true, entries: 20, fee: 12_345 }],
  nearest: [],
  operator: "GATIH76SLMO4USROC7KTUCNMBTBRSTGBVHCMNXLGEZRK4CKEFP5SLM2X",
  runUrl: "https://github.com/armlynobinguar/doqtri/actions/runs/1",
  error: null,
};

describe("statusOfExit", () => {
  it("maps the keeper's exit codes", () => {
    expect(statusOfExit(0, null)).toBe("ok");
    expect(statusOfExit(4, null)).toBe("alert");
    expect(statusOfExit(3, null)).toBe("archived");
    expect(statusOfExit(1, null)).toBe("failed");
    expect(statusOfExit(2, null)).toBe("failed");
    expect(statusOfExit(0, "RPC unreachable")).toBe("failed");
  });
});

describe("parseKeeperRecord", () => {
  it("maps a run record to a keeper_runs row", () => {
    const parsed = parseKeeperRecord(record);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.row).toMatchObject({
      network: "testnet",
      command: "extend",
      dry_run: false,
      trigger: "schedule",
      status: "ok",
      inspected: 1300,
      extended: 40,
      min_ledgers_left_after: 82_000,
      fee_stroops: 12_345,
      wallets_found: 4,
      wallet_candidates: 9,
      operator: record.operator,
      run_url: record.runUrl,
    });
  });

  it("refuses an unknown network or command and impossible times", () => {
    expect(parseKeeperRecord({ ...record, network: "futurenet" })).toEqual({ ok: false, error: "Unknown network." });
    expect(parseKeeperRecord({ ...record, command: "deploy" })).toEqual({ ok: false, error: "Unknown command." });
    expect(parseKeeperRecord({ ...record, finishedAt: "2026-12-10T04:00:00.000Z" })).toMatchObject({ ok: false });
    expect(parseKeeperRecord({ ...record, exitCode: -1 })).toMatchObject({ ok: false });
    expect(parseKeeperRecord("nope")).toMatchObject({ ok: false });
  });

  it("drops what is not a public key or an https link, and cuts long lists", () => {
    const parsed = parseKeeperRecord({
      ...record,
      operator: "SSECRET",
      runUrl: "javascript:alert(1)",
      alerts: Array.from({ length: 150 }, () => ({ label: "Doc(x)" })),
      trigger: "Not Valid!",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.row.operator).toBeNull();
    expect(parsed.row.run_url).toBeNull();
    expect(parsed.row.alerts).toHaveLength(100);
    expect(parsed.row.trigger).toBe("manual");
  });
});

/** A stand-in for the few PostgREST calls these make. */
function fakeAdmin(tables: Record<string, unknown[]>, rpc: Record<string, unknown> = {}) {
  const calls: { table: string; filters: unknown[] }[] = [];
  const builder = (table: string) => {
    const call = { table, filters: [] as unknown[] };
    calls.push(call);
    const b = {
      select: () => b,
      eq: (col: string, v: unknown) => (call.filters.push([col, v]), b),
      order: () => b,
      limit: () => b,
      then: (resolve: (v: unknown) => void) => resolve({ data: tables[table] ?? [], error: null }),
    };
    return b;
  };
  return {
    calls,
    admin: {
      from: vi.fn(builder),
      rpc: vi.fn(async (name: string) => ({ data: rpc[name] ?? null, error: null })),
    } as unknown as SupabaseClient,
  };
}

describe("keeperContext", () => {
  it("answers the network's wallet addresses and the 24-hour spend", async () => {
    const { admin, calls } = fakeAdmin({ smart_wallets: [{ address: "C1" }, { address: "C2" }] }, { keeper_spent_24h: "150" });
    expect(await keeperContext(admin, "testnet")).toEqual({ network: "testnet", wallets: ["C1", "C2"], spent24hStroops: 150 });
    expect(calls[0]).toEqual({ table: "smart_wallets", filters: [["network", "testnet"]] });
  });
});

describe("readKeeperRuns", () => {
  it("maps rows for the dashboard", async () => {
    const { admin } = fakeAdmin({
      keeper_runs: [
        {
          id: "r1",
          network: "testnet",
          command: "extend",
          dry_run: false,
          trigger: "schedule",
          status: "alert",
          exit_code: 4,
          started_at: "s",
          finished_at: "f",
          latest_ledger: 5,
          inspected: 10,
          extended: 2,
          planned: 3,
          failed: 0,
          alert_count: 1,
          min_ledgers_left_after: 100,
          fee_stroops: "77",
          cap_stroops: null,
          wallets_found: 2,
          by_role: {},
          alerts: [{ label: "Doc(x)" }],
          run_url: null,
          error: null,
        },
      ],
    });
    const [run] = await readKeeperRuns(admin, "testnet");
    expect(run).toMatchObject({ id: "r1", status: "alert", feeStroops: 77, capStroops: null, alertCount: 1, minLedgersLeftAfter: 100 });
  });
});
