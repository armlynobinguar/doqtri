import type { SupabaseClient } from "@supabase/supabase-js";
import { checkSnapshotText } from "@/lib/snapshots/check";
import { DoqtriRegistry, type ChainDocument } from "@/lib/stellar/contract-client";
import { getDocumentHistory, type DocumentHistory } from "@/lib/stellar/history";

/*
 * Storing the text of anchored versions (WP-4.8, DOQ-74), server-side.
 *
 * Nothing is stored on the client's word. A capture hashes the note as
 * Supabase holds it and stores it only if that is the hash the ledger holds
 * for the latest version; a backfill stores an uploaded past version only
 * if its hash is the one Horizon holds for that version. The insert runs on
 * the caller's session client, so the table's RLS (editors and up) applies
 * as well as these checks.
 */

/** Postgres unique_violation: the version is already stored. */
const UNIQUE_VIOLATION = "23505";
/** The table's own size limit (document_snapshots_markdown_size). */
export const MAX_SNAPSHOT_BYTES = 1_048_576;

export type ChainReads = {
  readDocument: (docId: string) => Promise<ChainDocument | null>;
  getHistory: (docId: string) => Promise<DocumentHistory | null>;
};

export const chainReads: ChainReads = {
  readDocument: (docId) => DoqtriRegistry.readDocument(docId),
  getHistory: (docId) => getDocumentHistory(docId),
};

export type StoreResult =
  | { ok: true; state: "stored" | "already-stored"; version: number; contentHash: string }
  | {
      ok: false;
      state: "not-anchored" | "unreachable" | "not-current" | "mismatch" | "unknown-version" | "history-incomplete" | "too-large" | "error";
      message: string;
      version?: number;
    };

/** A listing row: which versions are stored, and how they got there. */
export type SnapshotSummary = { version: number; contentHash: string; source: "anchor" | "backfill"; createdAt: string };

type Insert = {
  session: SupabaseClient;
  /** Service role: only to clear a squatting row the chain contradicts. */
  admin: SupabaseClient;
  docId: string;
  userId: string;
  version: number;
  contentHash: string;
  markdown: string;
  source: "anchor" | "backfill";
};

/**
 * Inserts a version already checked against the chain. A row already there
 * for that version with the same hash is fine. One with another hash can
 * only be a row the chain contradicts (an editor can insert any
 * self-consistent text under any version number): every reader treats it as
 * a mismatch, so it is replaced by the verified text rather than left to
 * block it.
 */
async function insertVerified(input: Insert): Promise<StoreResult> {
  const row = {
    document_id: input.docId,
    version: input.version,
    content_hash: input.contentHash,
    markdown: input.markdown,
    source: input.source,
    created_by: input.userId,
  };
  const { error } = await input.session.from("document_snapshots").insert(row);
  if (!error) return { ok: true, state: "stored", version: input.version, contentHash: input.contentHash };
  if (error.code !== UNIQUE_VIOLATION) {
    return { ok: false, state: "error", message: error.message };
  }

  const { data: existing, error: readError } = await input.admin
    .from("document_snapshots")
    .select("content_hash")
    .eq("document_id", input.docId)
    .eq("version", input.version)
    .maybeSingle();
  if (readError) return { ok: false, state: "error", message: readError.message };
  if (existing?.content_hash === input.contentHash) {
    return { ok: true, state: "already-stored", version: input.version, contentHash: input.contentHash };
  }
  const { error: replaceError } = await input.admin
    .from("document_snapshots")
    .delete()
    .eq("document_id", input.docId)
    .eq("version", input.version)
    .neq("content_hash", input.contentHash);
  if (replaceError) return { ok: false, state: "error", message: replaceError.message };
  const { error: retryError } = await input.admin.from("document_snapshots").insert(row);
  if (retryError) return { ok: false, state: "error", message: retryError.message };
  return { ok: true, state: "stored", version: input.version, contentHash: input.contentHash };
}

/**
 * Stores the note's saved text as its latest anchored version, if it is
 * that version: the ledger's latest hash must be the saved note's hash.
 * Run after Save & anchor or Mark done, and again whenever the ship panel
 * sees the latest version has no snapshot (a relayed write that landed
 * later, or a note anchored before snapshots existed).
 */
export async function captureLatest(
  params: { session: SupabaseClient; admin: SupabaseClient; docId: string; userId: string; markdown: string },
  reads: ChainReads = chainReads,
): Promise<StoreResult> {
  let doc: ChainDocument | null;
  try {
    doc = await reads.readDocument(params.docId);
  } catch {
    return { ok: false, state: "unreachable", message: "The ledger could not be read. Try again in a moment." };
  }
  if (!doc) return { ok: false, state: "not-anchored", message: "This note is not anchored yet." };

  const check = await checkSnapshotText(params.markdown, doc.contentHash);
  if (check.state !== "verified") {
    return {
      ok: false,
      state: "not-current",
      version: doc.version,
      message: `The saved note is not the text anchored as v${doc.version}, so it was not stored as v${doc.version}.`,
    };
  }
  return insertVerified({ ...params, version: doc.version, contentHash: check.hash, source: "anchor" });
}

/**
 * Stores an uploaded .md as version `version`, only if its SHA-256 is the
 * hash Horizon holds for that version. A history that could not number its
 * versions (the audit page's "incomplete") can't say which hash is vN, so
 * it stores nothing.
 */
export async function backfillVersion(
  params: { session: SupabaseClient; admin: SupabaseClient; docId: string; userId: string; version: number; markdown: string },
  reads: ChainReads = chainReads,
): Promise<StoreResult> {
  if (new TextEncoder().encode(params.markdown).byteLength > MAX_SNAPSHOT_BYTES) {
    return { ok: false, state: "too-large", message: "That file is larger than any note (1 MB)." };
  }
  let history: DocumentHistory | null;
  try {
    history = await reads.getHistory(params.docId);
  } catch {
    return { ok: false, state: "unreachable", message: "The version history could not be read. Try again in a moment." };
  }
  if (!history) return { ok: false, state: "not-anchored", message: "This note is not anchored yet." };
  if (history.incomplete) {
    return {
      ok: false,
      state: "history-incomplete",
      message: "Not every version of this note was found on the ledger, so version numbers can't be trusted for a backfill.",
    };
  }
  const anchored = history.versions.find((v) => v.version === params.version);
  if (!anchored) {
    return { ok: false, state: "unknown-version", version: params.version, message: `There is no anchored v${params.version}.` };
  }
  const check = await checkSnapshotText(params.markdown, anchored.contentHash);
  if (check.state !== "verified") {
    return {
      ok: false,
      state: "mismatch",
      version: params.version,
      message: `That file's SHA-256 is not the hash anchored as v${params.version}, so it was not stored.`,
    };
  }
  return insertVerified({ ...params, contentHash: check.hash, source: "backfill" });
}

/** The versions stored for a note, newest first (no text). */
export async function listSnapshots(client: SupabaseClient, docId: string): Promise<SnapshotSummary[] | null> {
  const { data, error } = await client
    .from("document_snapshots")
    .select("version, content_hash, source, created_at")
    .eq("document_id", docId)
    .order("version", { ascending: false });
  if (error) return null;
  return (data ?? []).map((row) => ({
    version: Number(row.version),
    contentHash: String(row.content_hash),
    source: row.source === "backfill" ? "backfill" : "anchor",
    createdAt: String(row.created_at),
  }));
}
