/**
 * Fee previews before a signature, and the fee actually charged after it
 * (WP-4.8, DOQ-67). See docs/sprint-2/fee-preview.md.
 *
 * Every number comes from a simulation the write already ran: the generated
 * client's own (Freighter writes, sponsored passkey writes) or payAndRelay's
 * (user-paid passkey writes). Nothing here simulates. The only extra network
 * read is getFeeStats, cached for 30 s.
 *
 * The UI side is one mounted <FeeConfirmHost> (components/vault/fee-confirm.tsx)
 * that registers itself with setFeeConfirmer. Writes call confirmFee(preview)
 * just before the wallet or passkey prompt opens; with no host mounted (tests,
 * server code) it lets the write through.
 */
import type { rpc } from "@stellar/stellar-sdk";
import { DoqtriError } from "@/lib/stellar/errors";

export type FeePreview = {
  /** The simulation's minResourceFee: CPU, I/O, storage rent and events. */
  resourceFeeStroops: bigint;
  /** The inclusion fee expected: the bid, or the network's median when that is lower. */
  inclusionFeeStroops: bigint;
  /** resource + inclusion. An estimate, not a cap: the charge can come out higher or lower. */
  estimatedTotal: bigint;
  /** The most the signer authorises: the tx's fee field, or the fee cap a passkey wallet signs. 0 when sponsored. */
  maxAuthorized: bigint;
  /** Doqtri pays (passkey writes through Channels); the user pays nothing. */
  sponsored: boolean;
};

type FeeStats = Pick<rpc.Api.GetFeeStatsResponse, "sorobanInclusionFee">;

/** Builds a preview from a simulation's minResourceFee. Pure. */
export function feePreview({
  minResourceFee,
  inclusionBid,
  maxAuthorized,
  feeStats = null,
  sponsored = false,
}: {
  minResourceFee: string | bigint;
  /** What the transaction bids (or, for the relay, the fixed inclusion fee it charges). */
  inclusionBid: bigint;
  maxAuthorized: bigint;
  /** Leave out where the inclusion fee is fixed rather than bid (the user-paid relay). */
  feeStats?: FeeStats | null;
  sponsored?: boolean;
}): FeePreview {
  const resourceFeeStroops = BigInt(minResourceFee);
  const median = feeStats ? BigInt(feeStats.sorobanInclusionFee.p50) : null;
  // Without surge pricing a transaction pays the going rate, not its whole bid.
  const inclusionFeeStroops = median !== null && median < inclusionBid ? median : inclusionBid;
  return {
    resourceFeeStroops,
    inclusionFeeStroops,
    estimatedTotal: resourceFeeStroops + inclusionFeeStroops,
    maxAuthorized: sponsored ? BigInt(0) : maxAuthorized,
    sponsored,
  };
}

const FEE_STATS_TTL_MS = 30_000;
let feeStatsCache: { at: number; stats: Promise<FeeStats | null> } | null = null;

/** getFeeStats, shared for 30 s; null when the RPC can't answer (the preview falls back to the bid). */
export function cachedFeeStats(server: Pick<rpc.Server, "getFeeStats">, now = Date.now()): Promise<FeeStats | null> {
  if (feeStatsCache && now - feeStatsCache.at < FEE_STATS_TTL_MS) return feeStatsCache.stats;
  const stats = Promise.resolve()
    .then(() => server.getFeeStats())
    .catch(() => null);
  feeStatsCache = { at: now, stats };
  return stats;
}

/**
 * The preview for a generated client's AssembledTransaction, from the
 * simulation it already ran: `built.fee` is the assembled fee field (bid +
 * resource fee), which is what a Freighter signer authorises. Null when the
 * transaction carries no simulation.
 */
export async function previewAssembled(
  tx: { simulation?: unknown; built?: { fee: string } },
  server: Pick<rpc.Server, "getFeeStats">,
  { sponsored = false }: { sponsored?: boolean } = {},
): Promise<FeePreview | null> {
  const minResourceFee = (tx.simulation as { minResourceFee?: string } | undefined)?.minResourceFee;
  if (minResourceFee === undefined || !tx.built) return null;
  const fee = BigInt(tx.built.fee);
  const bid = fee - BigInt(minResourceFee);
  return feePreview({
    minResourceFee,
    inclusionBid: bid > BigInt(0) ? bid : BigInt(0),
    maxAuthorized: fee,
    feeStats: await cachedFeeStats(server),
    sponsored,
  });
}

/** The fee a confirmed (or failed) transaction was charged, from getTransaction/pollTransaction; null when unknown. */
export function actualFeeFromResult(response: rpc.Api.GetTransactionResponse | null | undefined): bigint | null {
  if (!response || !("resultXdr" in response) || !response.resultXdr) return null;
  return BigInt(response.resultXdr.feeCharged().toString());
}

/** Stroops as XLM: up to 7 decimals below 1 XLM, 4 above, trailing zeros dropped. */
export function formatFeeXlm(stroops: bigint): string {
  const xlm = Number(stroops) / 1e7;
  return xlm.toLocaleString("en-US", { maximumFractionDigits: xlm >= 1 ? 4 : 7 });
}

// --- Asking the user ---

export type FeeConfirmer = (preview: FeePreview) => Promise<boolean>;
let confirmer: FeeConfirmer | null = null;

/** Set by the mounted FeeConfirmHost; null to unregister. */
export function setFeeConfirmer(next: FeeConfirmer | null): void {
  confirmer = next;
}

export const FEE_DECLINED = "Cancelled. Nothing was signed or sent.";

/**
 * Shows `preview` and waits for the user. Call it after simulating and before
 * the wallet or passkey prompt. Throws USER_REJECTED when they cancel; a
 * no-op with no preview or no mounted host.
 */
export async function confirmFee(preview: FeePreview | null): Promise<void> {
  if (!preview || !confirmer) return;
  if (!(await confirmer(preview))) throw new DoqtriError("USER_REJECTED", FEE_DECLINED);
}
