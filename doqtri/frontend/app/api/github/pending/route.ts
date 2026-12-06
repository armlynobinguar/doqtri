import { NextResponse } from "next/server";
import { statusRank } from "@/lib/github/status";
import { DoqtriRegistry } from "@/lib/stellar/contract-client";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase/server";
import { loadMemberDocument } from "@/lib/workspace-docs";

export const runtime = "nodejs";

/*
 * Node moves GitHub queued for the owner (WP-4.8, DOQ-76): the note's
 * workspace hasn't made the Doqtri bot an on-chain editor, so the webhook
 * couldn't sign. The ship panel lists them and the owner anchors them all
 * with one signature.
 *
 *   GET  ?docId=            open moves, for members (RLS).
 *   POST { docId, txHash }  after that signature: marks resolved every open
 *                           move the ledger now shows done (the node's
 *                           status is at or past the target). The ledger
 *                           decides, not the request. Editors and up.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TX = /^[0-9a-f]{64}$/;
const NO_STORE = { "Cache-Control": "no-store" };

export type PendingMove = {
  id: string;
  nodeId: string;
  targetStatus: "Built" | "Verified";
  artifactRef: string;
  evidence: Record<string, unknown>;
  createdAt: string;
};

async function caller() {
  const session = await createSupabaseServerClient();
  const {
    data: { user },
  } = await session.auth.getUser();
  return { session, user };
}

export async function GET(request: Request) {
  const { session, user } = await caller();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const docId = new URL(request.url).searchParams.get("docId") ?? "";
  if (!UUID.test(docId)) return NextResponse.json({ error: "Note not found" }, { status: 404 });
  const { data, error } = await session
    .from("github_pending_anchors")
    .select("id, node_id, target_status, artifact_ref, evidence, created_at")
    .eq("document_id", docId)
    .is("resolved_at", null)
    .order("created_at");
  if (error) return NextResponse.json({ error: "Pending moves are unavailable right now." }, { status: 503, headers: NO_STORE });
  const moves: PendingMove[] = (data ?? []).map((r) => ({
    id: r.id,
    nodeId: r.node_id,
    targetStatus: r.target_status,
    artifactRef: r.artifact_ref,
    evidence: (r.evidence ?? {}) as Record<string, unknown>,
    createdAt: r.created_at,
  }));
  return NextResponse.json({ moves }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const { user } = await caller();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  let body: { docId?: unknown; txHash?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Malformed request body" }, { status: 400 });
  }
  const docId = typeof body.docId === "string" ? body.docId : "";
  const txHash = typeof body.txHash === "string" && TX.test(body.txHash) ? body.txHash : null;
  if (!UUID.test(docId)) return NextResponse.json({ error: "Note not found" }, { status: 404 });

  const admin = createSupabaseAdminClient();
  const member = await loadMemberDocument(admin, { userId: user.id, docId, minRole: "editor" });
  if (!member.ok) {
    if (member.reason === "forbidden") return NextResponse.json({ error: "You can read this note but not change it." }, { status: 403 });
    if (member.reason === "error") return NextResponse.json({ error: member.message }, { status: 500 });
    return NextResponse.json({ error: "Note not found" }, { status: 404 });
  }

  const { data: open, error } = await admin
    .from("github_pending_anchors")
    .select("id, node_id, target_status")
    .eq("document_id", docId)
    .is("resolved_at", null);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const resolved: string[] = [];
  for (const move of open ?? []) {
    let status: string | null;
    try {
      status = (await DoqtriRegistry.readNode(docId, String(move.node_id)))?.status ?? null;
    } catch {
      return NextResponse.json({ error: "The ledger could not be read. Try again in a moment." }, { status: 503 });
    }
    if (statusRank(status) >= statusRank(String(move.target_status))) resolved.push(String(move.id));
  }
  if (resolved.length) {
    const { error: updateError } = await admin
      .from("github_pending_anchors")
      .update({ resolved_at: new Date().toISOString(), resolved_tx: txHash })
      .in("id", resolved);
    if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });
  }
  return NextResponse.json({ resolved: resolved.length, open: (open?.length ?? 0) - resolved.length }, { headers: NO_STORE });
}
