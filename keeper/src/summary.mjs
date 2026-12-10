// A run as Markdown, for a GitHub Actions job summary ($GITHUB_STEP_SUMMARY). Pure.
import { ledgersToDays } from "./plan.mjs";

const days = (ledgers) => (ledgers === null || ledgers === undefined ? "–" : `${ledgersToDays(ledgers).toFixed(1)} d`);
const xlm = (stroops) => `${((stroops ?? 0) / 1e7).toFixed(4)} XLM`;
const cell = (s) => String(s ?? "–").replace(/\|/g, "\\|");

/** The headline: what happened, in one line a person reads first. */
export function headline(record) {
  if (record.error) return `Keeper run failed: ${record.error}`;
  const mode = record.dryRun ? "dry run" : record.command;
  const done = record.dryRun ? `${record.counts.planned ?? 0} would be extended` : `${record.counts.extended ?? 0} extended`;
  const alerts = record.alertCount ? ` · ${record.alertCount} need attention` : "";
  return `Keeper ${mode} on ${record.network}: ${record.counts.inspected ?? 0} entries checked, ${done}${alerts}`;
}

/** The whole summary: headline, per-role table, fees, alerts, failures, transactions. */
export function markdownSummary(record) {
  const lines = [`## ${record.alertCount || record.error || record.exitCode ? "⚠️ " : ""}${headline(record)}`, ""];
  lines.push(`Ledger ${record.latestLedger ?? "–"} · trigger ${record.trigger} · exit ${record.exitCode}`, "");
  lines.push("| Covers | Checked | Expiring | Archived | Missing | Extended | Fewest left before | Fewest left after |", "|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const [role, s] of Object.entries(record.byRole ?? {})) {
    lines.push(`| ${cell(role)} | ${s.checked} | ${s.expiring} | ${s.archived} | ${s.missing} | ${s.extended} | ${days(s.minLedgersLeft)} | ${days(s.minLedgersLeftAfter)} |`);
  }
  lines.push("");
  if (record.wallets) lines.push(`Passkey wallets: ${record.wallets.found} kept of ${record.wallets.candidates} contract addresses checked.`, "");
  const fee = record.dryRun ? `estimated resource fee ${xlm(record.feeStroops)}` : `fees ${xlm(record.feeStroops)}`;
  lines.push(`${fee} · cap ${record.capStroops === null ? "–" : xlm(record.capStroops)}${record.capLimitedBy === "daily" ? " (what is left of the daily cap)" : ""}`, "");
  if (record.alerts?.length) {
    lines.push(`### Needs attention (${record.alertCount})`, "", "| Entry | Covers | Status | Left | Why |", "|---|---|---|---:|---|");
    for (const a of record.alerts.slice(0, 30)) lines.push(`| ${cell(a.label)} | ${cell(a.role)} | ${a.status} | ${days(a.ledgersLeft)} | ${cell(a.reason)} |`);
    if (record.alertCount > 30) lines.push("", `…and ${record.alertCount - 30} more in the JSON report.`);
    lines.push("");
  }
  if (record.failed?.length) {
    lines.push(`### Failed (${record.failed.length})`, "");
    for (const f of record.failed.slice(0, 20)) lines.push(`- \`${f.key.slice(0, 24)}…\` ${cell(f.error)}`);
    lines.push("");
  }
  if (record.transactions?.length) {
    lines.push("### Transactions", "");
    for (const t of record.transactions) lines.push(`- \`${t.hash}\` ${t.ok ? "ok" : t.unconfirmed ? "UNCONFIRMED" : "FAILED"}, ${t.entries} entries, ${xlm(t.fee)}`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}
