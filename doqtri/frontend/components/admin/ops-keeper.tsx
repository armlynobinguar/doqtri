import { ExternalLinkIcon } from "lucide-react";
import { OPS_TONE } from "@/components/admin/ops-tone";
import { StatusTag } from "@/components/ui/status-tag";
import type { OpsKeeper, OpsKeeperRun, OpsStatus } from "@/lib/ops/types";

/** A run's status as a dashboard tone: anything that needs a person is crit. */
export const KEEPER_RUN_TONE: Record<OpsKeeperRun["status"], OpsStatus> = {
  ok: "ok",
  alert: "crit",
  archived: "crit",
  failed: "crit",
};

/** "extend", "dry run" or "inspect": what a run did. */
export function keeperRunMode(run: Pick<OpsKeeperRun, "command" | "dryRun">): string {
  if (run.command === "inspect") return "inspect";
  return run.dryRun ? "dry run" : run.command;
}

const xlm = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 4 })} XLM`;

/**
 * The storage keeper's recent runs (DOQ-77), newest first: what each checked
 * and extended, the fewest days left after it, and what it paid. Each row
 * links to its workflow run, whose summary lists every alert.
 */
export function OpsKeeperSection({ keeper }: { keeper: OpsKeeper }) {
  return (
    <section aria-labelledby="ops-keeper" className="flex flex-col gap-3">
      <div>
        <h2 id="ops-keeper" className="text-xl font-semibold tracking-tight">
          Storage keeper
        </h2>
        <p className="text-muted-foreground text-[13px]">
          Daily TTL renewal for every contract and passkey wallet Doqtri depends on (.github/workflows/keeper.yml).
        </p>
      </div>
      {!keeper.ok ? (
        <p role="alert" className="text-muted-foreground text-[13px]">
          {keeper.error}
        </p>
      ) : keeper.runs.length === 0 ? (
        <p className="text-muted-foreground text-[13px]">No keeper run is recorded on this network yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--glass-lo)]">
          <table className="w-full min-w-[680px] text-[13px]">
            <caption className="sr-only">Recent storage keeper runs</caption>
            <thead className="text-muted-foreground bg-[var(--glass)] text-left text-[12px]">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Finished</th>
                <th scope="col" className="px-3 py-2 font-medium">Run</th>
                <th scope="col" className="px-3 py-2 font-medium">Status</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Checked</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Extended</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Alerts</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Nearest after</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Fees</th>
              </tr>
            </thead>
            <tbody>
              {keeper.runs.map((run) => (
                <tr key={run.id} className="border-t border-[var(--glass-lo)]">
                  <td className="px-3 py-2 font-mono tabular-nums">
                    {run.finishedAt.slice(0, 16).replace("T", " ")} UTC
                  </td>
                  <td className="px-3 py-2">
                    {run.runUrl ? (
                      <a href={run.runUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                        {run.trigger} {keeperRunMode(run)}
                        <ExternalLinkIcon className="size-3" />
                      </a>
                    ) : (
                      `${run.trigger} ${keeperRunMode(run)}`
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <StatusTag tone={OPS_TONE[KEEPER_RUN_TONE[run.status]]}>{run.status}</StatusTag>
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{run.inspected.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {run.dryRun ? `${run.planned.toLocaleString("en-US")} planned` : run.extended.toLocaleString("en-US")}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{run.alertCount.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {run.minDaysLeftAfter === null ? "—" : `${run.minDaysLeftAfter} d`}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {run.dryRun ? `~${xlm(run.feeXlm)}` : xlm(run.feeXlm)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
