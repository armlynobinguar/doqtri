/**
 * The audit page's review sign-offs (WP-4.8, DOQ-62). Reviewers and
 * attestations are read from DoqtriSignoff, which is authoritative and
 * stores who named each reviewer and when, and when each attestation was
 * signed. The contract keeps no transaction hashes, so those come from the
 * events indexer (DOQ-63): an `add` event at the reviewer's `added_ledger`,
 * an `attest` event for the same version and reviewer. Where the indexer has
 * no row (older than its coverage, or not indexed yet) the entry is shown
 * without a link.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { RPC_URL, SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import { decodeEvent, getDocEvents, type DocChainEvent } from "@/lib/stellar/events-indexer";
import { scanRegistryEvents, type EventSource } from "@/lib/stellar/history";
import { DoqtriSignoff, type SignoffAttestation, type SignoffReviewer } from "@/lib/stellar/signoff-client";

/**
 * Versions whose attestations are read: all of them up to this many, else
 * the latest this many plus every version the indexer saw an attestation on.
 */
export const MAX_VERSIONS_READ = 20;

export function versionsToRead(current: number, indexedVersions: number[]): number[] {
  const from = Math.max(1, current - MAX_VERSIONS_READ + 1);
  const versions = new Set(indexedVersions.filter((v) => Number.isInteger(v) && v >= 1 && v <= current));
  for (let v = from; v <= current; v++) versions.add(v);
  return [...versions].sort((a, b) => b - a);
}

export type AuditReviewer = SignoffReviewer & { txHash: string | null };
export type AuditAttestation = SignoffAttestation & { txHash: string | null };

export type AuditSignoff = {
  reviewers: AuditReviewer[];
  /** Newest version first; versions nobody signed off on are left out. */
  versions: { version: number; attestations: AuditAttestation[] }[];
  /** Versions whose attestations couldn't be read just now, newest first; empty when all were. */
  unreadVersions: number[];
};

/** Puts each indexed event's transaction on the record it wrote. */
export function withTxHashes(
  reviewers: SignoffReviewer[],
  attestations: SignoffAttestation[],
  events: DocChainEvent[],
): { reviewers: AuditReviewer[]; attestations: AuditAttestation[] } {
  const txOf = (action: string, match: (decoded: Record<string, string | number>, ledger: number) => boolean) =>
    events.find((e) => e.kind === "signoff" && e.action === action && e.decoded && match(e.decoded, e.ledger))?.tx_hash ?? null;
  return {
    reviewers: reviewers.map((r) => ({
      ...r,
      // A reviewer named, removed and named again has several add events; theirs is at added_ledger.
      txHash: txOf("add", (d, ledger) => d.reviewer === r.reviewer && ledger === r.addedLedger),
    })),
    attestations: attestations.map((a) => ({
      ...a,
      // Write-once per (version, reviewer), so at most one event matches.
      txHash: txOf("attest", (d) => d.reviewer === a.reviewer && Number(d.version) === a.version),
    })),
  };
}

/** Ledgers per getEvents slice: under the ~10,000 one testnet RPC request scans. */
export const SLICE_LEDGERS = 9_000;

/**
 * This note's DoqtriSignoff events still in the RPC's window (about a
 * week), decoded like the indexer's rows (DOQ-75). Used for the links when
 * the indexer has none (not configured, not caught up), so a fresh sign-off
 * links to its transaction at once. Topics are ("signoff", action, doc_id).
 */
export async function rpcSignoffEvents(
  docId: string,
  contractId: string,
  server: EventSource = new rpc.Server(RPC_URL) as unknown as EventSource,
): Promise<DocChainEvent[]> {
  const filters: rpc.Api.EventFilter[] = [
    {
      type: "contract",
      contractIds: [contractId],
      topics: [[xdr.ScVal.scvSymbol("signoff").toXDR("base64"), "*", nativeToScVal(docId, { type: "string" }).toXDR("base64")]],
    },
  ];
  // Testnet's RPC scans at most ~10,000 ledgers per request and answers an
  // empty page past that, which scanRegistryEvents takes as a slice's end;
  // slices of at most SLICE_LEDGERS keep every ledger of the window read.
  const { oldestLedger, latestLedger } = await server.getHealth();
  const slices = Math.max(1, Math.ceil((latestLedger - oldestLedger) / SLICE_LEDGERS));
  const { events } = await scanRegistryEvents(server, filters, { slices, maxPages: slices + 4 });
  return events
    .map((e) => decodeEvent(e as unknown as rpc.Api.EventResponse, "signoff"))
    .filter((row) => row.doc_id === docId)
    .map(({ event_id, ledger, ledger_closed_at, tx_hash, kind, action, doc_id, workspace_id, decoded }) => ({
      event_id,
      ledger,
      ledger_closed_at,
      tx_hash,
      kind,
      action,
      doc_id,
      workspace_id,
      decoded,
    }));
}

/**
 * Everything the page shows; only call it with SIGNOFF_CONTRACT_ID set.
 * Throws when the reviewer list can't be read. A version whose attestations
 * can't be read is left out and listed in `unreadVersions`; an unreachable
 * indexer (or no service-role client) only drops the links.
 */
export async function loadAuditSignoff(client: () => SupabaseClient, docId: string, current: number): Promise<AuditSignoff> {
  const contractId = SIGNOFF_CONTRACT_ID;
  if (!contractId) throw new Error("NEXT_PUBLIC_SIGNOFF_CONTRACT_ID is not set");
  // shortcut: one page of indexed events (500); a note with more sign-off events than that loses links on the rest.
  const indexed = await Promise.resolve()
    .then(() => getDocEvents(client(), docId, undefined, contractId))
    .catch(() => null);
  const events = indexed?.events ?? [];
  const indexedVersions = events.filter((e) => e.action === "attest" && e.decoded).map((e) => Number(e.decoded!.version));
  const versions = versionsToRead(current, indexedVersions);
  const [reviewers, perVersion] = await Promise.all([
    DoqtriSignoff.getReviewers(docId),
    Promise.allSettled(versions.map((v) => DoqtriSignoff.getAttestations(docId, v))),
  ]);
  const read = perVersion.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  let linked = withTxHashes(reviewers, read, events);
  // Anything the indexer couldn't link is looked up in the RPC's own window.
  if ([...linked.reviewers, ...linked.attestations].some((entry) => entry.txHash === null)) {
    const recent = await rpcSignoffEvents(docId, contractId).catch(() => []);
    if (recent.length) linked = withTxHashes(reviewers, read, [...events, ...recent]);
  }
  return {
    reviewers: linked.reviewers,
    versions: versions
      .map((version) => ({ version, attestations: linked.attestations.filter((a) => a.version === version) }))
      .filter((v) => v.attestations.length > 0),
    unreadVersions: versions.filter((_, i) => perVersion[i].status === "rejected"),
  };
}
