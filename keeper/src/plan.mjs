// Which entries to extend or restore, how to batch them, and the report. Pure: no network.

export const LEDGERS_PER_DAY = 17280; // 5-second ledgers, as the contract's DAY_IN_LEDGERS

export const daysToLedgers = (days) => Math.round(days * LEDGERS_PER_DAY);
export const ledgersToDays = (ledgers) => ledgers / LEDGERS_PER_DAY;

/**
 * Status of one entry read at `latestLedger`.
 *  missing  the RPC returned nothing for the key (never written, deleted, or
 *           an entry the RPC no longer serves)
 *  archived returned but no longer live (liveUntil 0 or behind the ledger)
 *  expiring live, with at most `thresholdLedgers` left
 *  live     live, with more than that left
 */
export function classify(liveUntil, latestLedger, thresholdLedgers) {
  if (liveUntil === undefined || liveUntil === null) return "missing";
  if (liveUntil < latestLedger) return "archived";
  return liveUntil - latestLedger <= thresholdLedgers ? "expiring" : "live";
}

/** One row per key: `reads` is the RPC's answer, keyed by key id. */
export function inspectRows(keys, reads, latestLedger, thresholdLedgers) {
  return keys.map(({ id, label, contract, role, durability }) => {
    const liveUntil = reads.get(id)?.liveUntil ?? null;
    const status = classify(liveUntil, latestLedger, thresholdLedgers);
    const ledgersLeft = liveUntil === null ? null : Math.max(0, liveUntil - latestLedger);
    return {
      key: id,
      label,
      contract,
      role: role ?? null,
      durability,
      liveUntilLedgerSeq: liveUntil,
      ledgersLeft,
      daysLeft: ledgersLeft === null ? null : Number(ledgersToDays(ledgersLeft).toFixed(1)),
      status,
    };
  });
}

/**
 * Extend only what is live and inside the threshold: nothing above it costs a
 * fee. Fewest ledgers left first, so a run stopped by the fee cap has spent
 * it on the entries closest to archiving.
 */
export function selectForExtend(rows) {
  return {
    selected: rows.filter((r) => r.status === "expiring").sort((a, b) => a.ledgersLeft - b.ledgersLeft),
    skipped: rows.filter((r) => r.status !== "expiring").map((r) => ({ ...r, reason: skipReason(r.status) })),
  };
}

function skipReason(status) {
  if (status === "live") return "above threshold";
  if (status === "archived") return "archived: run restore";
  return "missing";
}

/**
 * Archived persistent entries can be restored; temporary ones are gone for
 * good, and a missing entry has nothing the RPC can show us to restore.
 */
export function selectForRestore(rows) {
  const archived = rows.filter((r) => r.status === "archived");
  return {
    selected: archived.filter((r) => r.durability === "persistent"),
    unrestorable: [
      ...archived.filter((r) => r.durability !== "persistent").map((r) => ({ ...r, reason: "temporary entries cannot be restored" })),
      ...rows.filter((r) => r.status === "missing").map((r) => ({ ...r, reason: "not served by RPC" })),
    ],
    skipped: rows.filter((r) => r.status === "live" || r.status === "expiring").map((r) => ({ ...r, reason: "live" })),
  };
}

const SHARED_WALLET_ROLES = new Set(["webauthn-verifier", "threshold-policy"]);

/**
 * Whether an archived row may be reported without alerting, under
 * `--report-archived-wallets`: a wallet's own entries (abandoned test
 * wallets, most often), and a wallet's entries in the shared verifier and
 * policy. Never the shared contracts' own instance or code, without which no
 * wallet can sign, and never a Doqtri contract's.
 */
export function quietWhenArchived(r) {
  if (r.role === "wallet") return true;
  return SHARED_WALLET_ROLES.has(r.role) && r.label !== "instance" && !r.label.startsWith("code ");
}

/** Archived entries that stop the run (exit 3). */
export function blockingArchived(rows, { reportArchivedWallets = false } = {}) {
  return rows.filter((r) => r.status === "archived" && !(reportArchivedWallets && quietWhenArchived(r))).length;
}

/**
 * Entries that need a person, after this run: archived ones, a missing
 * instance or code entry (its contract or wallet is gone from RPC), and live
 * ones with `alertLedgers` or fewer left that this run did not extend (a dry
 * run, the fee cap, a failed batch). Fewest ledgers left first.
 */
export function findAlerts(rows, { alertLedgers, extended = new Set(), reportArchivedWallets = false }) {
  const alerts = [];
  for (const r of rows) {
    let reason = null;
    if (extended.has(r.key)) continue; // extended or restored by this run
    if (r.status === "archived" && reportArchivedWallets && quietWhenArchived(r)) continue;
    if (r.status === "archived") reason = "archived: run restore";
    else if (r.status === "missing" && (r.label === "instance" || r.label.startsWith("code "))) reason = "missing from RPC";
    else if ((r.status === "expiring" || r.status === "live") && r.ledgersLeft <= alertLedgers && !extended.has(r.key)) reason = "near expiry, not extended";
    if (reason) alerts.push({ key: r.key, label: r.label, role: r.role, contract: r.contract, status: r.status, ledgersLeft: r.ledgersLeft, daysLeft: r.daysLeft, reason });
  }
  return alerts.sort((a, b) => (a.ledgersLeft ?? -1) - (b.ledgersLeft ?? -1));
}

/**
 * Per role (registry, signoff, wallet...): entries checked, by status, how
 * many were extended, and the fewest ledgers left before and after the run.
 * An extended entry counts as `extendToLedgers` left after.
 */
export function summarizeByRole(rows, { extended = new Set(), extendToLedgers = null } = {}) {
  const out = {};
  for (const r of rows) {
    const role = r.role ?? "contract";
    const s = (out[role] ??= { checked: 0, live: 0, expiring: 0, archived: 0, missing: 0, extended: 0, minLedgersLeft: null, minLedgersLeftAfter: null });
    s.checked += 1;
    s[r.status] += 1;
    if (r.ledgersLeft === null || r.status === "archived") continue;
    const after = extended.has(r.key) && extendToLedgers !== null ? Math.max(extendToLedgers, r.ledgersLeft) : r.ledgersLeft;
    if (extended.has(r.key)) s.extended += 1;
    s.minLedgersLeft = s.minLedgersLeft === null ? r.ledgersLeft : Math.min(s.minLedgersLeft, r.ledgersLeft);
    s.minLedgersLeftAfter = s.minLedgersLeftAfter === null ? after : Math.min(s.minLedgersLeftAfter, after);
  }
  return out;
}

/**
 * What this run may spend, in stroops: `--max-fee-xlm`, lowered to what is
 * left of `--daily-cap-xlm` after the fees the run log shows for the last 24
 * hours. Without a daily cap, or without the log, the run cap alone applies.
 * Never below 0, so a spent budget sends nothing.
 */
export function runCapStroops({ maxFeeXlm, dailyCapXlm = null, spent24hStroops = null }) {
  const run = Math.round(maxFeeXlm * 1e7);
  if (dailyCapXlm === null || dailyCapXlm === undefined) return { capStroops: run, limitedBy: "run" };
  if (spent24hStroops === null || spent24hStroops === undefined) return { capStroops: run, limitedBy: "run", note: "no 24-hour spend known: run cap only" };
  const left = Math.max(0, Math.round(dailyCapXlm * 1e7) - spent24hStroops);
  return left < run ? { capStroops: left, limitedBy: "daily" } : { capStroops: run, limitedBy: "run" };
}

export function batches(items, size) {
  if (!Number.isInteger(size) || size < 1) throw new Error(`batch size must be a positive integer, got ${size}`);
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * The run's report. `results` has one entry per batch:
 * `{ keys: [id], ok, hash?, error?, fee? }` (dry runs: `ok` true, no hash).
 */
export function summarize({ command, network, latestLedger, dryRun, rows, skipped = [], unrestorable = [], results = [] }) {
  const done = results.filter((r) => r.ok).flatMap((r) => r.keys);
  const unconfirmed = results.filter((r) => r.unconfirmed).map(({ hash, keys }) => ({ hash, entries: keys.length }));
  const failed = results.filter((r) => !r.ok && !r.unconfirmed).flatMap((r) => r.keys.map((key) => ({ key, error: r.error, hash: r.hash ?? null })));
  const byStatus = {};
  for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  return {
    command,
    network,
    latestLedger,
    dryRun: Boolean(dryRun),
    counts: {
      inspected: rows.length,
      ...byStatus,
      ...(command === "inspect"
        ? {}
        : {
            [command === "restore" ? "restored" : "extended"]: dryRun ? 0 : done.length,
            planned: results.reduce((n, r) => n + r.keys.length, 0),
            skipped: skipped.length,
            unrestorable: unrestorable.length,
            failed: failed.length,
            unconfirmed: unconfirmed.reduce((n, u) => n + u.entries, 0),
          }),
    },
    // Dry runs: the simulated resource fee. Real runs: the fee each transaction bid (stroops).
    feeStroops: results.filter((r) => !r.aborted).reduce((sum, r) => sum + (r.fee ?? 0), 0),
    transactions: results
      .filter((r) => r.hash)
      .map(({ hash, ok, keys, fee, unconfirmed: pending }) => ({ hash, ok, ...(pending ? { unconfirmed: true } : {}), entries: keys.length, fee: fee ?? null })),
    failed,
    unconfirmed,
    unrestorable: unrestorable.map(({ key, label, reason }) => ({ key, label, reason })),
    rows,
  };
}
