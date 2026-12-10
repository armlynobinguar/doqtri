// The run record the app keeps (keeper_runs), and the calls to the app's /api/ops/keeper.

/** Alerts, failures and nearest entries kept in the stored record; the JSON artifact keeps everything. */
export const RECORD_LIMITS = { alerts: 100, failed: 50, nearest: 20, transactions: 100 };

/**
 * The record of one run for the app: counts, per-role ledgers left, fees,
 * alerts and failures. Rows are cut to the `nearest` entries by ledgers
 * left after the run. Public data only: keys, labels, hashes, public keys.
 */
export function runRecord(report, { trigger = "manual", startedAt, finishedAt, exitCode, runUrl = null, extendToLedgers = null, extended = new Set() }) {
  const after = (r) => (extended.has(r.key) && extendToLedgers !== null ? Math.max(extendToLedgers, r.ledgersLeft ?? 0) : r.ledgersLeft);
  const nearest = report.rows
    .filter((r) => r.ledgersLeft !== null && r.status !== "archived")
    .map((r) => ({ label: r.label, role: r.role, contract: r.contract, ledgersLeft: r.ledgersLeft, ledgersLeftAfter: after(r), extended: extended.has(r.key) }))
    .sort((a, b) => a.ledgersLeftAfter - b.ledgersLeftAfter)
    .slice(0, RECORD_LIMITS.nearest);
  const afters = Object.values(report.byRole ?? {})
    .map((s) => s.minLedgersLeftAfter)
    .filter((n) => n !== null && n !== undefined);
  return {
    network: report.network,
    command: report.command,
    dryRun: report.dryRun,
    trigger,
    startedAt,
    finishedAt,
    exitCode,
    latestLedger: report.latestLedger,
    counts: report.counts,
    byRole: report.byRole ?? {},
    minLedgersLeftAfter: afters.length ? Math.min(...afters) : null,
    feeStroops: report.feeStroops,
    capStroops: report.capStroops ?? null,
    capLimitedBy: report.capLimitedBy ?? null,
    wallets: report.wallets ? { candidates: report.wallets.candidates, found: report.wallets.found.length } : null,
    alerts: (report.alerts ?? []).slice(0, RECORD_LIMITS.alerts).map(({ label, role, contract, status, ledgersLeft, reason }) => ({ label, role, contract, status, ledgersLeft, reason })),
    alertCount: (report.alerts ?? []).length,
    failed: report.failed.slice(0, RECORD_LIMITS.failed),
    transactions: report.transactions.slice(0, RECORD_LIMITS.transactions),
    nearest,
    operator: report.operator ?? null,
    runUrl,
    error: report.error ?? null,
  };
}

const endpoint = (appUrl) => `${appUrl.replace(/\/+$/, "")}/api/ops/keeper`;

/**
 * What the app knows for this network: its passkey wallets' addresses and
 * the keeper's fees in the last 24 hours. Throws on any answer but a
 * well-formed 200, so a caller can choose to go on without it.
 */
export async function fetchAppContext(appUrl, token, network, fetchImpl = fetch) {
  const res = await fetchImpl(`${endpoint(appUrl)}?network=${encodeURIComponent(network)}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`the app answered HTTP ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body?.wallets) || !Number.isFinite(body?.spent24hStroops)) throw new Error("the app's answer has no wallets or spend");
  return { wallets: body.wallets.filter((w) => typeof w === "string"), spent24hStroops: body.spent24hStroops };
}

/** Stores a run record. Never throws: `{ ok, status?, error? }`. */
export async function postRunRecord(appUrl, token, record, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(endpoint(appUrl), {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(record),
      signal: AbortSignal.timeout(20_000),
    });
    return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: `the app answered HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err).split("\n")[0] };
  }
}
