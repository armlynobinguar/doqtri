import { ageSeconds, formatAge, formatXlm, highIsBad, lowIsBad, type Limits } from "@/lib/ops/levels";
import type { OpsDeps } from "@/lib/ops/deps";
import { CHECK_TIMEOUT_MS } from "@/lib/ops/run-check";
import type { OpsCheckDef, OpsKeeper, OpsResult } from "@/lib/ops/types";
import type { KeeperRun } from "@/lib/ops/keeper-runs";

/**
 * The storage keeper on the ops dashboard (keeper/, WP-4.8, DOQ-77): when it
 * last ran, what that run left, how close the nearest entry it watches is to
 * archiving, and what it paid. It runs daily from GitHub Actions
 * (.github/workflows/keeper.yml) and records each run in keeper_runs.
 */

/** Daily runs: a day and a bit is late, two missed runs is broken. */
export const KEEPER_RUN_AGE_HOURS: Limits = { warn: 26, crit: 50 };
/**
 * Fewest days left on any entry after the last run. The keeper extends what
 * has 30 days or less to 90, so after a healthy run nothing should be under
 * two weeks.
 */
export const KEEPER_NEAREST_DAYS: Limits = { warn: 14, crit: 7 };

const LEDGERS_PER_DAY = 17280;
const days = (ledgers: number) => ledgers / LEDGERS_PER_DAY;

/** Whether this deployment expects keeper runs: the workflow needs KEEPER_APP_TOKEN to report here. */
const keeperReports = () => Boolean(process.env.KEEPER_APP_TOKEN?.trim());

const off: OpsResult = { status: "off", value: "—", detail: "KEEPER_APP_TOKEN is unset: keeper runs are not recorded here" };

/** The latest run that extended or tried to (not a hand-run inspect). */
const latest = (runs: KeeperRun[]) => runs.find((r) => r.command !== "inspect") ?? runs[0] ?? null;

function check(id: string, section: OpsCheckDef["section"], label: string, run: (runs: KeeperRun[]) => OpsResult, deps: OpsDeps): OpsCheckDef {
  return {
    id,
    section,
    label,
    run: async () => (keeperReports() ? run(await deps.keeperRuns()) : off),
  };
}

export function keeperChecks(deps: OpsDeps): OpsCheckDef[] {
  return [
    check(
      "keeper-last-run",
      "health",
      "Storage keeper: last run",
      (runs) => {
        const last = latest(runs);
        if (!last) return { status: "crit", value: "None yet", detail: "No keeper run recorded: the TTL of contracts and wallets is not being renewed" };
        const age = ageSeconds(last.finishedAt, deps.now()) ?? Infinity;
        return {
          status: highIsBad(age / 3600, KEEPER_RUN_AGE_HOURS),
          value: `${Number.isFinite(age) ? `${formatAge(age)} ago` : "time unknown"}`,
          threshold: `daily · warn ≥ ${KEEPER_RUN_AGE_HOURS.warn} h · crit ≥ ${KEEPER_RUN_AGE_HOURS.crit} h`,
          detail: `${last.trigger}${last.dryRun ? " dry run" : ` ${last.command}`}`,
        };
      },
      deps,
    ),

    check(
      "keeper-result",
      "health",
      "Storage keeper: last result",
      (runs) => {
        const last = latest(runs);
        if (!last) return { status: "unknown", value: "—", detail: "No keeper run recorded" };
        const what = `${last.inspected.toLocaleString("en-US")} checked · ${(last.dryRun ? last.planned : last.extended).toLocaleString("en-US")} ${last.dryRun ? "would be extended" : "extended"}`;
        if (last.status === "failed") return { status: "crit", value: "Failed", detail: last.error ?? `exit ${last.exitCode}: a batch failed, hit the fee cap or was unconfirmed` };
        if (last.status === "archived") return { status: "crit", value: "Archived entries", detail: `${what} · restore them by hand (doqtri/docs/runbooks/storage-keeper.md)` };
        if (last.status === "alert") {
          const first = last.alerts[0];
          return {
            status: "crit",
            value: `${last.alertCount} near expiry`,
            detail: `not extended${last.dryRun ? " (dry run: no keeper key?)" : ""}${first ? ` · first: ${first.role ?? ""} ${first.label}` : ""}`,
          };
        }
        if (last.dryRun && last.trigger === "schedule") return { status: "warn", value: "Dry run only", detail: `${what} · the scheduled run has no keeper key` };
        return { status: "ok", value: "Ok", detail: what };
      },
      deps,
    ),

    check(
      "keeper-nearest",
      "spendable",
      "Storage TTL, nearest entry",
      (runs) => {
        const last = latest(runs);
        if (!last || last.minLedgersLeftAfter === null) return { status: "unknown", value: "—", detail: "No keeper run with entries recorded" };
        const d = days(last.minLedgersLeftAfter);
        const nearest = Object.entries(last.byRole).sort(
          ([, a], [, b]) => (a.minLedgersLeftAfter ?? Infinity) - (b.minLedgersLeftAfter ?? Infinity),
        )[0]?.[0];
        return {
          status: lowIsBad(d, KEEPER_NEAREST_DAYS),
          value: `${Math.max(0, Math.floor(d))} days`,
          threshold: `after the last run · warn < ${KEEPER_NEAREST_DAYS.warn} days · crit < ${KEEPER_NEAREST_DAYS.crit} days`,
          detail: `every contract, wallet and code entry the keeper watches${nearest ? ` · nearest: ${nearest}` : ""}`,
        };
      },
      deps,
    ),

    check(
      "keeper-fees",
      "spendable",
      "Storage keeper fees, 24 h",
      (runs) => {
        const since = deps.now() - 24 * 3600 * 1000;
        const paid = runs.filter((r) => !r.dryRun && Date.parse(r.finishedAt) > since);
        const stroops = paid.reduce((sum, r) => sum + r.feeStroops, 0);
        const cap = latest(runs)?.capStroops ?? null;
        return {
          status: "ok",
          value: formatXlm(stroops / 1e7),
          detail: `${paid.length} paid run${paid.length === 1 ? "" : "s"}${cap === null ? "" : ` · last run's cap ${formatXlm(cap / 1e7)}`}`,
        };
      },
      deps,
    ),
  ];
}

/** The recent runs table: what each run did, newest first. Never throws. */
export async function keeperSection(deps: OpsDeps, timeoutMs = CHECK_TIMEOUT_MS): Promise<OpsKeeper> {
  if (!keeperReports()) return { ok: false, error: "KEEPER_APP_TOKEN is unset: keeper runs are not recorded here." };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
  });
  try {
    const runs = await Promise.race([deps.keeperRuns(), timeout]);
    return {
      ok: true,
      runs: runs.map((r) => ({
        id: r.id,
        finishedAt: r.finishedAt,
        trigger: r.trigger,
        command: r.command,
        dryRun: r.dryRun,
        status: r.status,
        inspected: r.inspected,
        extended: r.dryRun ? 0 : r.extended,
        planned: r.planned,
        alertCount: r.alertCount,
        minDaysLeftAfter: r.minLedgersLeftAfter === null ? null : Math.floor(days(r.minLedgersLeftAfter)),
        feeXlm: r.feeStroops / 1e7,
        runUrl: r.runUrl,
      })),
    };
  } catch {
    return { ok: false, error: "The keeper's run log could not be read." };
  } finally {
    clearTimeout(timer);
  }
}
