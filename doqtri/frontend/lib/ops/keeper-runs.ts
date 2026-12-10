import type { SupabaseClient } from "@supabase/supabase-js";
import type { StellarNetwork } from "@/lib/stellar/smart-wallet-config";

/**
 * The storage keeper's run log (keeper/, WP-4.8, DOQ-77). The scheduled
 * workflow POSTs each run's record to /api/ops/keeper; /admin/ops reads the
 * latest runs. Before a run, the keeper reads this network's passkey wallets
 * and its own fees of the last 24 hours from the same route.
 */

export type KeeperRunStatus = "ok" | "alert" | "archived" | "failed";

/** One contract or wallet type's totals in a run (keeper/src/plan.mjs summarizeByRole). */
export type KeeperRoleSummary = {
  checked: number;
  live: number;
  expiring: number;
  archived: number;
  missing: number;
  extended: number;
  minLedgersLeft: number | null;
  minLedgersLeftAfter: number | null;
};

export type KeeperAlert = {
  label: string;
  role: string | null;
  contract: string | null;
  status: string;
  ledgersLeft: number | null;
  reason: string;
};

/** A stored run, as the dashboard reads it. */
export type KeeperRun = {
  id: string;
  network: StellarNetwork;
  command: "inspect" | "extend" | "restore";
  dryRun: boolean;
  trigger: string;
  status: KeeperRunStatus;
  exitCode: number;
  startedAt: string;
  finishedAt: string;
  latestLedger: number | null;
  inspected: number;
  extended: number;
  planned: number;
  failed: number;
  alertCount: number;
  minLedgersLeftAfter: number | null;
  feeStroops: number;
  capStroops: number | null;
  walletsFound: number | null;
  byRole: Record<string, KeeperRoleSummary>;
  alerts: KeeperAlert[];
  runUrl: string | null;
  error: string | null;
};

/** The largest record the route takes; a real one is a few kilobytes. */
export const MAX_RECORD_BYTES = 256 * 1024;

const COMMANDS = ["inspect", "extend", "restore"] as const;

/** A run's status from the keeper's exit code. */
export function statusOfExit(code: number, error: string | null): KeeperRunStatus {
  if (error || code === 1 || code === 2) return "failed";
  if (code === 3) return "archived";
  if (code === 4) return "alert";
  return code === 0 ? "ok" : "failed";
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : 0);
const countOrNull = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const timestamp = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

/** The keeper_runs row for a posted record, or why it was refused. */
export function parseKeeperRecord(body: unknown): { ok: true; row: Record<string, unknown> } | { ok: false; error: string } {
  if (!isObject(body)) return { ok: false, error: "The record is not an object." };
  const network = body.network;
  if (network !== "testnet" && network !== "mainnet") return { ok: false, error: "Unknown network." };
  const command = body.command;
  if (!COMMANDS.includes(command as (typeof COMMANDS)[number])) return { ok: false, error: "Unknown command." };
  const startedAt = timestamp(body.startedAt);
  const finishedAt = timestamp(body.finishedAt);
  if (!startedAt || !finishedAt || finishedAt < startedAt) return { ok: false, error: "Bad start or finish time." };
  const exitCode = body.exitCode;
  if (!Number.isInteger(exitCode) || (exitCode as number) < 0 || (exitCode as number) > 255) return { ok: false, error: "Bad exit code." };
  const trigger = typeof body.trigger === "string" && /^[a-z_-]{1,32}$/.test(body.trigger) ? body.trigger : "manual";
  const error = typeof body.error === "string" && body.error ? body.error.slice(0, 500) : null;
  const counts = isObject(body.counts) ? body.counts : {};
  const wallets = isObject(body.wallets) ? body.wallets : null;
  const operator = typeof body.operator === "string" && /^G[A-Z2-7]{55}$/.test(body.operator) ? body.operator : null;
  const runUrl = typeof body.runUrl === "string" && body.runUrl.startsWith("https://") && body.runUrl.length <= 300 ? body.runUrl : null;
  return {
    ok: true,
    row: {
      network,
      command,
      dry_run: body.dryRun === true,
      trigger,
      status: statusOfExit(exitCode as number, error),
      exit_code: exitCode,
      started_at: startedAt,
      finished_at: finishedAt,
      latest_ledger: countOrNull(body.latestLedger) || null,
      inspected: count(counts.inspected),
      extended: count(counts.extended ?? counts.restored),
      planned: count(counts.planned),
      failed: count(counts.failed),
      alert_count: count(body.alertCount),
      min_ledgers_left_after: countOrNull(body.minLedgersLeftAfter),
      fee_stroops: count(body.feeStroops),
      cap_stroops: countOrNull(body.capStroops),
      wallets_found: wallets ? countOrNull(wallets.found) : null,
      wallet_candidates: wallets ? countOrNull(wallets.candidates) : null,
      by_role: isObject(body.byRole) ? body.byRole : {},
      alerts: list(body.alerts, 100),
      failures: list(body.failed, 50),
      transactions: list(body.transactions, 100),
      nearest: list(body.nearest, 20),
      operator,
      run_url: runUrl,
      error,
    },
  };
}

export async function recordKeeperRun(admin: SupabaseClient, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await admin.from("keeper_runs").insert(row).select("id").single();
  if (error) throw new Error(`recording the keeper run failed: ${error.message}`);
  return (data as { id: string }).id;
}

/**
 * What a run needs before it starts: this network's passkey wallets (every
 * smart_wallets address, public on the ledger) and the keeper's fees of the
 * last 24 hours.
 */
export async function keeperContext(
  admin: SupabaseClient,
  network: StellarNetwork,
): Promise<{ network: StellarNetwork; wallets: string[]; spent24hStroops: number }> {
  const [wallets, spent] = await Promise.all([
    admin.from("smart_wallets").select("address").eq("network", network).order("created_at"),
    admin.rpc("keeper_spent_24h", { p_network: network }),
  ]);
  if (wallets.error) throw new Error(`reading smart_wallets failed: ${wallets.error.message}`);
  if (spent.error) throw new Error(`keeper_spent_24h failed: ${spent.error.message}`);
  return {
    network,
    wallets: (wallets.data ?? []).map((w) => (w as { address: string }).address),
    spent24hStroops: Number(spent.data ?? 0),
  };
}

const RUN_COLUMNS =
  "id, network, command, dry_run, trigger, status, exit_code, started_at, finished_at, latest_ledger, inspected, extended, planned, failed, alert_count, min_ledgers_left_after, fee_stroops, cap_stroops, wallets_found, by_role, alerts, run_url, error";

/** The latest runs on a network, newest first. */
export async function readKeeperRuns(admin: SupabaseClient, network: StellarNetwork, limit = 10): Promise<KeeperRun[]> {
  const { data, error } = await admin
    .from("keeper_runs")
    .select(RUN_COLUMNS)
    .eq("network", network)
    .order("finished_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`reading keeper_runs failed: ${error.message}`);
  return (data ?? []).map((r: Record<string, unknown>) => ({
    id: r.id as string,
    network: r.network as StellarNetwork,
    command: r.command as KeeperRun["command"],
    dryRun: Boolean(r.dry_run),
    trigger: r.trigger as string,
    status: r.status as KeeperRunStatus,
    exitCode: r.exit_code as number,
    startedAt: r.started_at as string,
    finishedAt: r.finished_at as string,
    latestLedger: (r.latest_ledger as number | null) ?? null,
    inspected: r.inspected as number,
    extended: r.extended as number,
    planned: r.planned as number,
    failed: r.failed as number,
    alertCount: r.alert_count as number,
    minLedgersLeftAfter: (r.min_ledgers_left_after as number | null) ?? null,
    feeStroops: Number(r.fee_stroops ?? 0),
    capStroops: r.cap_stroops === null || r.cap_stroops === undefined ? null : Number(r.cap_stroops),
    walletsFound: (r.wallets_found as number | null) ?? null,
    byRole: (r.by_role as Record<string, KeeperRoleSummary>) ?? {},
    alerts: (r.alerts as KeeperAlert[]) ?? [],
    runUrl: (r.run_url as string | null) ?? null,
    error: (r.error as string | null) ?? null,
  }));
}
