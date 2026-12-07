import type { SnapshotSummary, StoreResult } from "@/lib/snapshots/store";

/*
 * The vault's calls to /api/notes/<id>/snapshots (WP-4.8, DOQ-74). The
 * server does every check; these only carry the request and the answer.
 */

export type { SnapshotSummary };

type Answer = StoreResult | { ok: false; state: "error"; message: string };

async function send(docId: string, body: object): Promise<Answer> {
  try {
    const res = await fetch(`/api/notes/${encodeURIComponent(docId)}/snapshots`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as { ok?: unknown; error?: string } | null;
    if (json && typeof json.ok === "boolean") return json as StoreResult;
    return { ok: false, state: "error", message: json?.error ?? `The server answered ${res.status}.` };
  } catch {
    return { ok: false, state: "error", message: "The snapshot could not be sent. Check your connection." };
  }
}

/** Asks the server to store the saved note as its latest anchored version. */
export function captureSnapshot(docId: string): Promise<Answer> {
  return send(docId, { action: "capture" });
}

/** Asks the server to store `markdown` as version `version`, if its hash is that version's. */
export function backfillSnapshot(docId: string, version: number, markdown: string): Promise<Answer> {
  return send(docId, { action: "backfill", version, markdown });
}

/** Stored versions, or null when they can't be read (the migration not applied, offline). */
export async function listStoredSnapshots(docId: string): Promise<SnapshotSummary[] | null> {
  try {
    const res = await fetch(`/api/notes/${encodeURIComponent(docId)}/snapshots`, { cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json()) as { snapshots?: SnapshotSummary[] };
    return Array.isArray(json.snapshots) ? json.snapshots : null;
  } catch {
    return null;
  }
}

/**
 * Whether the ship panel should capture the latest version now: the ledger
 * has a version, the saved note is that version's text (`upToDate`), the
 * stored list was read, and that version isn't in it. Covers a relayed
 * write that landed after the panel stopped waiting, and notes anchored
 * before snapshots existed. `tried` stops it asking twice for one version.
 */
export function shouldCapture(params: {
  chainVersion: number | null;
  upToDate: boolean;
  stored: readonly Pick<SnapshotSummary, "version">[] | null;
  tried: ReadonlySet<number>;
  canWrite: boolean;
}): boolean {
  const { chainVersion, upToDate, stored, tried, canWrite } = params;
  if (chainVersion == null || !upToDate || stored == null || !canWrite) return false;
  if (tried.has(chainVersion)) return false;
  return !stored.some((s) => s.version === chainVersion);
}

/** One line for a store answer, for a toast. */
export function describeStore(answer: Answer, what: string): string {
  if (answer.ok) {
    return answer.state === "stored"
      ? `${what}: v${answer.version} stored, verified against chain`
      : `${what}: v${answer.version} was already stored`;
  }
  return answer.message;
}
