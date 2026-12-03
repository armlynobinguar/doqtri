import { timingSafeEqual } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { runChainJobs } from "@/lib/stellar/chain-jobs";
import { runWalletTopUps } from "@/lib/stellar/wallet-topups";
import { readSchedulerHealth, schedulerWarning } from "@/lib/stellar/chain-jobs-scheduler";
import { runPendingWrites } from "@/lib/stellar/pending-writes";
import { runReferralSync } from "@/lib/referral-activity";
import { runEventsIndexer } from "@/lib/stellar/events-indexer";
import { logError } from "@/lib/log-error";

export const runtime = "nodejs";
export const maxDuration = 300;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The scheduled run of the on-chain follow-up queue (chain-jobs.ts), so a
 * removal whose send failed is retried until the ledger confirms it even
 * when nobody opens the members screen (D-16). Called every minute by the
 * database's pg_cron job, and once a day by the Vercel cron in vercel.json
 * as a backstop (backend/migrations/20261025090000_chain_jobs_scheduler.sql),
 * with `Authorization: Bearer $CRON_SECRET`; refused without it.
 *
 * Every response carries `scheduler`, whether the pg_cron job can run
 * (chain-jobs-scheduler.ts), and a run logs a warning when it cannot, so
 * the daily backstop's log says when it is all there is.
 *
 * Each run also settles paid writes the relay answered 202 for
 * (pending-writes.ts, DOQ-5), reported as `pendingWrites`, or null when the
 * ledger or the database couldn't be read. It runs alongside the queue, not
 * before it, and within its own time budget, so a slow ledger never holds up
 * the queue's on-chain revocations; the queue runs either way.
 *
 * The same run retries new wallets' failed Friendbot top-ups
 * (wallet-topups.ts, DOQ-6; testnet only) alongside the chain jobs, and
 * reports them as `topUps`, null when that queue could not run.
 *
 * It also syncs referred users' on-chain activity (referral-activity.ts,
 * DOQ-23), reported as `referrals`, null when that could not run.
 *
 * And it copies the contracts' new Soroban events into chain_events
 * (events-indexer.ts, DOQ-63), since the RPC keeps them only about 7 days,
 * reported as `events` per contract, null when that could not run. None of
 * the five stops the others.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const admin = createSupabaseAdminClient();
  const scheduler = await readSchedulerHealth(admin);
  const warning = schedulerWarning(scheduler);
  if (warning) console.warn(`[chain/jobs] ${warning}`);
  const settling = runPendingWrites(admin).catch((error: Error) => {
    console.error(`[chain/jobs] pending writes not settled: ${error.message}`);
    return null;
  });
  const topUps = runWalletTopUps(admin).catch((error) => {
    logError("[chain/jobs] wallet top-ups failed", error);
    return null;
  });
  const referrals = runReferralSync(admin).catch((error) => {
    logError("[chain/jobs] referral sync failed", error);
    return null;
  });
  const events = runEventsIndexer(admin).catch((error) => {
    logError("[chain/jobs] events indexer failed", error);
    return null;
  });
  try {
    const queue = await runChainJobs(admin, { limit: 50 });
    return Response.json({
      ...queue,
      pendingWrites: await settling,
      topUps: await topUps,
      referrals: await referrals,
      events: await events,
      scheduler,
    });
  } catch (error) {
    logError("[chain/jobs] failed", error);
    return Response.json(
      {
        error: "The queue couldn't run.",
        pendingWrites: await settling,
        topUps: await topUps,
        referrals: await referrals,
        events: await events,
        scheduler,
      },
      { status: 503 },
    );
  }
}
