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
