// Sends a run's batches under its fee cap. The network call is passed in, so this is testable without one.

/**
 * Sends `plan` (batches of rows) one by one through `send(batch, canSpend)`,
 * which answers like sendFootprintTx. Before a batch is signed, `canSpend(fee)`
 * says whether the run's fees so far plus this one stay within `capStroops`;
 * if not, that batch comes back `aborted` and the run stops, unsent.
 * A dry run sends nothing and never stops on the cap, but reports whether a
 * real run would have (`wouldPassCap`). An unconfirmed transaction also stops
 * the run: it may still land, and a second send could pay twice.
 */
export async function sendBatches({ plan, send, capStroops, dryRun, log = () => {} }) {
  const results = [];
  let spent = 0;
  let stoppedBy = null;
  for (const [i, batch] of plan.entries()) {
    const res = await send(batch, (fee) => spent + fee <= capStroops);
    results.push({ keys: batch.map((r) => r.key), ...res });
    if (!res.aborted) spent += res.fee ?? 0;
    const what = res.ok ? (res.hash ? `ok ${res.hash}` : `simulated, resource fee ${res.fee} stroops`) : res.unconfirmed ? res.error : `FAILED ${res.error}`;
    log(`batch ${i + 1}/${plan.length}: ${batch.length} entries ${what}`);
    if (res.aborted) {
      stoppedBy = "fee cap";
      log(`stopping: the next batch would pass the fee cap of ${(capStroops / 1e7).toFixed(4)} XLM`);
      break;
    }
    if (res.unconfirmed) {
      stoppedBy = "unconfirmed";
      log("stopping: a transaction is unconfirmed; check it before running again");
      break;
    }
  }
  const wouldPassCap = Boolean(dryRun) && spent > capStroops;
  if (wouldPassCap) log(`warning: a real run would stop at the fee cap of ${(capStroops / 1e7).toFixed(4)} XLM (estimate ${(spent / 1e7).toFixed(4)} XLM)`);
  const extended = new Set(dryRun ? [] : results.filter((r) => r.ok).flatMap((r) => r.keys));
  return { results, spentStroops: spent, stoppedBy, wouldPassCap, extended };
}
