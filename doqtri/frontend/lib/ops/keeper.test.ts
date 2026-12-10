import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpsDeps } from "@/lib/ops/deps";
import { keeperChecks, keeperSection } from "@/lib/ops/keeper";
import type { KeeperRun } from "@/lib/ops/keeper-runs";
import { runCheck } from "@/lib/ops/run-check";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const DAY = 17280;

function run(over: Partial<KeeperRun> = {}): KeeperRun {
  return {
    id: "r1",
    network: "testnet",
    command: "extend",
    dryRun: false,
    trigger: "schedule",
    status: "ok",
    exitCode: 0,
    startedAt: hoursAgo(3),
    finishedAt: hoursAgo(2),
    latestLedger: 6_172_968,
    inspected: 2463,
    extended: 79,
    planned: 79,
    failed: 0,
    alertCount: 0,
    minLedgersLeftAfter: 32 * DAY,
    feeStroops: 240_000_000,
    capStroops: 250_000_000,
    walletsFound: 160,
    byRole: {
      registry: { checked: 1164, live: 1164, expiring: 0, archived: 0, missing: 0, extended: 0, minLedgersLeft: 86 * DAY, minLedgersLeftAfter: 86 * DAY },
      market: { checked: 62, live: 62, expiring: 0, archived: 0, missing: 0, extended: 0, minLedgersLeft: 32 * DAY, minLedgersLeftAfter: 32 * DAY },
    },
    alerts: [],
    runUrl: "https://github.com/armlynobinguar/doqtri/actions/runs/1",
    error: null,
    ...over,
  };
}

const deps = (runs: KeeperRun[] | (() => Promise<KeeperRun[]>)) =>
  ({ now: () => NOW, keeperRuns: typeof runs === "function" ? runs : async () => runs }) as unknown as OpsDeps;

async function check(id: string, d: OpsDeps) {
  const def = keeperChecks(d).find((c) => c.id === id);
  if (!def) throw new Error(`no check ${id}`);
  return runCheck(def);
}

beforeEach(() => vi.stubEnv("KEEPER_APP_TOKEN", "t"));
afterEach(() => vi.unstubAllEnvs());

describe("keeper checks", () => {
  it("are off when the keeper does not report to this deployment", async () => {
    vi.stubEnv("KEEPER_APP_TOKEN", "");
    for (const id of ["keeper-last-run", "keeper-result", "keeper-nearest", "keeper-fees"]) {
      expect((await check(id, deps([run()]))).status).toBe("off");
    }
  });

  it("last run: ok when recent, warn after a missed day, crit after two or with none", async () => {
    expect((await check("keeper-last-run", deps([run()]))).status).toBe("ok");
    expect((await check("keeper-last-run", deps([run({ finishedAt: hoursAgo(30) })]))).status).toBe("warn");
    expect((await check("keeper-last-run", deps([run({ finishedAt: hoursAgo(60) })]))).status).toBe("crit");
    expect(await check("keeper-last-run", deps([]))).toMatchObject({ status: "crit", value: "None yet" });
  });

  it("last run: an inspect by hand does not count as the keeper running", async () => {
    const runs = [run({ command: "inspect", finishedAt: hoursAgo(1) }), run({ finishedAt: hoursAgo(60) })];
    expect((await check("keeper-last-run", deps(runs))).status).toBe("crit");
  });

  it("result: crit when it failed, found archived entries or left entries near expiry", async () => {
    expect(await check("keeper-result", deps([run()]))).toMatchObject({ status: "ok", detail: "2,463 checked · 79 extended" });
    expect(await check("keeper-result", deps([run({ status: "failed", error: "RPC unreachable" })]))).toMatchObject({ status: "crit", detail: "RPC unreachable" });
    expect((await check("keeper-result", deps([run({ status: "archived" })]))).value).toBe("Archived entries");
    const alert = await check(
      "keeper-result",
      deps([run({ status: "alert", alertCount: 3, alerts: [{ label: "instance", role: "wallet", contract: "C", status: "expiring", ledgersLeft: 10, reason: "near expiry, not extended" }] })]),
    );
    expect(alert).toMatchObject({ status: "crit", value: "3 near expiry" });
    expect(alert.detail).toMatch(/wallet instance/);
  });

  it("result: warns when the scheduled run only dry-runs", async () => {
    expect((await check("keeper-result", deps([run({ dryRun: true })]))).value).toBe("Dry run only");
  });

  it("nearest: days left after the last run, and which type is nearest", async () => {
    const ok = await check("keeper-nearest", deps([run()]));
    expect(ok).toMatchObject({ status: "ok", value: "32 days" });
    expect(ok.detail).toMatch(/nearest: market/);
    expect((await check("keeper-nearest", deps([run({ minLedgersLeftAfter: 10 * DAY })]))).status).toBe("warn");
    expect((await check("keeper-nearest", deps([run({ minLedgersLeftAfter: 2 * DAY })]))).status).toBe("crit");
  });

  it("fees: what paid runs bid in the last 24 hours, not dry runs or older runs", async () => {
    const runs = [run(), run({ dryRun: true, feeStroops: 999_000_000 }), run({ finishedAt: hoursAgo(30), feeStroops: 100_000_000 })];
    expect(await check("keeper-fees", deps(runs))).toMatchObject({ value: "24 XLM", detail: "1 paid run · last run's cap 25 XLM" });
  });
});

describe("keeperSection", () => {
  it("lists the recent runs for the table", async () => {
    const section = await keeperSection(deps([run(), run({ id: "r2", dryRun: true })]));
    expect(section.ok).toBe(true);
    if (!section.ok) return;
    expect(section.runs.map((r) => [r.id, r.extended, r.minDaysLeftAfter, r.feeXlm])).toEqual([
      ["r1", 79, 32, 24],
      ["r2", 0, 32, 24],
    ]);
  });

  it("says why it has nothing to show", async () => {
    expect(await keeperSection(deps(async () => Promise.reject(new Error("down"))))).toEqual({ ok: false, error: "The keeper's run log could not be read." });
    vi.stubEnv("KEEPER_APP_TOKEN", "");
    expect((await keeperSection(deps([]))).ok).toBe(false);
  });
});
