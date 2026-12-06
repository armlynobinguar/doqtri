import { SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import { DoqtriSignoff, type SignoffAttestation, type SignoffReviewer } from "@/lib/stellar/signoff-client";

/*
 * Where one version stands on review sign-off (WP-4.8, DOQ-75), always from
 * the chain: DoqtriSignoff's reviewer list and the version's attestations.
 * Doqtri's invites (signoff_invites) say who was asked; they never count as
 * a sign-off.
 *
 *   signed / total   reviewers on the current list who attested this
 *                    version, out of the list. "waiting for sign-off (1/2)".
 *   signedBy         everyone who attested this version, a reviewer since
 *                    removed included: the contract keeps their attestation,
 *                    so "Signed off by N" counts them.
 */

export type SignoffProgress = {
  version: number;
  /** Current reviewers who signed this version. */
  signed: number;
  /** Current reviewers. */
  total: number;
  /** Every address with an attestation on this version, in signing order. */
  signedBy: string[];
  state: "no-reviewers" | "waiting" | "signed-off";
};

export function signoffProgress(
  version: number,
  reviewers: readonly Pick<SignoffReviewer, "reviewer">[],
  attestations: readonly Pick<SignoffAttestation, "reviewer" | "version">[],
): SignoffProgress {
  const onVersion = attestations.filter((a) => a.version === version);
  const signedBy = [...new Set(onVersion.map((a) => a.reviewer))];
  const current = new Set(reviewers.map((r) => r.reviewer));
  const signed = signedBy.filter((a) => current.has(a)).length;
  const total = current.size;
  const state = total === 0 ? "no-reviewers" : signed >= total ? "signed-off" : "waiting";
  return { version, signed, total, signedBy, state };
}

/** "waiting for sign-off (1/2)", "signed off (2/2)", or null with no reviewers. */
export function progressLabel(progress: Pick<SignoffProgress, "signed" | "total" | "state">): string | null {
  if (progress.state === "no-reviewers") return null;
  const count = `(${progress.signed}/${progress.total})`;
  return progress.state === "signed-off" ? `signed off ${count}` : `waiting for sign-off ${count}`;
}

/** "Signed off by 2", or null when nobody signed. */
export function signedOffByLabel(count: number): string | null {
  return count > 0 ? `Signed off by ${count}` : null;
}

/**
 * Reads one version's progress from the deployed DoqtriSignoff. Null when
 * the contract isn't configured; throws on transport errors, so callers can
 * leave the sign-off line out rather than show "0".
 */
export async function loadSignoffProgress(docId: string, version: number): Promise<SignoffProgress | null> {
  if (!SIGNOFF_CONTRACT_ID) return null;
  const [reviewers, attestations] = await Promise.all([
    DoqtriSignoff.getReviewers(docId),
    DoqtriSignoff.getAttestations(docId, version),
  ]);
  return signoffProgress(version, reviewers, attestations);
}

/** Who signed each of `versions`, by version; a version that can't be read is left out. */
export async function loadSignedBy(docId: string, versions: readonly number[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (!SIGNOFF_CONTRACT_ID) return out;
  const reads = await Promise.allSettled(versions.map((v) => DoqtriSignoff.getAttestations(docId, v)));
  reads.forEach((read, i) => {
    if (read.status === "fulfilled") out.set(versions[i], [...new Set(read.value.map((a) => a.reviewer))]);
  });
  return out;
}
