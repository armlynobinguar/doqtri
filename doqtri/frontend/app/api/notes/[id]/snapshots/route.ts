import { NextResponse } from "next/server";
import { backfillVersion, captureLatest, listSnapshots, MAX_SNAPSHOT_BYTES, type StoreResult } from "@/lib/snapshots/store";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase/server";
import { loadMemberDocument } from "@/lib/workspace-docs";

export const runtime = "nodejs";

/*
 * The text of a note's anchored versions (WP-4.8, DOQ-74).
 *
 *   GET   which versions are stored, for members (viewer and up). No text.
 *   POST  { action: "capture" }: store the saved note as its latest
 *         anchored version, if the ledger's latest hash is its hash.
 *         { action: "backfill", version, markdown }: store an uploaded past
 *         version, if Horizon's hash for that version is its hash.
 *         Editors and up, as for anchoring.
 *
 * The client never decides what is stored: a capture hashes the note as
 * Supabase holds it, and both compare with the ledger (lib/snapshots).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "no-store" };

/** HTTP status for a store result. */
export function statusOf(result: StoreResult): number {
  if (result.ok) return result.state === "stored" ? 201 : 200;
  switch (result.state) {
    case "mismatch":
      return 422;
    case "unknown-version":
      return 404;
    case "not-anchored":
    case "not-current":
    case "history-incomplete":
      return 409;
    case "too-large":
      return 413;
    case "unreachable":
      return 503;
    default:
      return 500;
  }
}

async function caller() {
  const session = await createSupabaseServerClient();
  const {
    data: { user },
  } = await session.auth.getUser();
  return { session, user };
}

export async function GET(_request: Request, context: RouteContext<"/api/notes/[id]/snapshots">) {
  const { id } = await context.params;
  const { session, user } = await caller();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!UUID.test(id)) return NextResponse.json({ error: "Note not found" }, { status: 404 });

  const snapshots = await listSnapshots(session, id);
  if (snapshots === null) {
    // The table is missing (migration not applied) or unreadable: say so
    // rather than "none stored", which would invite a pointless backfill.
    return NextResponse.json({ error: "Snapshots are unavailable right now." }, { status: 503, headers: NO_STORE });
  }
  return NextResponse.json({ snapshots }, { headers: NO_STORE });
}

export async function POST(request: Request, context: RouteContext<"/api/notes/[id]/snapshots">) {
  const { id } = await context.params;
  const { session, user } = await caller();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!UUID.test(id)) return NextResponse.json({ error: "Note not found" }, { status: 404 });

  // A body of about the largest note, plus JSON's escaping.
  const raw = await request.text().catch(() => "");
  if (raw.length > MAX_SNAPSHOT_BYTES * 2) {
    return NextResponse.json({ error: "That file is larger than any note (1 MB)." }, { status: 413 });
  }
  let body: { action?: unknown; version?: unknown; markdown?: unknown };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return NextResponse.json({ error: "Malformed request body" }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  const found = await loadMemberDocument<{ markdown: string }>(admin, {
    userId: user.id,
    docId: id,
    columns: "markdown",
    minRole: "editor",
  });
  if (!found.ok) {
    if (found.reason === "forbidden") {
      return NextResponse.json({ error: "You can read this note but not change it.", code: "READ_ONLY" }, { status: 403 });
    }
    if (found.reason === "error") return NextResponse.json({ error: found.message }, { status: 500 });
    return NextResponse.json({ error: "Note not found" }, { status: 404 });
  }

  let result: StoreResult;
  if (body.action === "capture") {
    result = await captureLatest({ session, admin, docId: id, userId: user.id, markdown: String(found.doc.markdown ?? "") });
  } else if (body.action === "backfill") {
    const version = body.version;
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 || typeof body.markdown !== "string") {
      return NextResponse.json({ error: "A backfill needs a version number and the file's text" }, { status: 400 });
    }
    result = await backfillVersion({ session, admin, docId: id, userId: user.id, version, markdown: body.markdown });
  } else {
    return NextResponse.json({ error: 'action must be "capture" or "backfill"' }, { status: 400 });
  }

  const status = statusOf(result);
  return NextResponse.json(result.ok ? result : { ...result, error: result.message }, { status, headers: NO_STORE });
}
