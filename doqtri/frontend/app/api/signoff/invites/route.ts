import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { consumeRateLimit } from "@/lib/rate-limit";
import { checkInvite, NO_WALLET_FOR_EMAIL, parseInviteTarget, type InviteRefusal, type InviteView } from "@/lib/signoff/invites";
import { SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import { DoqtriRegistry } from "@/lib/stellar/contract-client";
import { NETWORK } from "@/lib/stellar/smart-wallet-config";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase/server";
import { loadMemberDocument } from "@/lib/workspace-docs";

export const runtime = "nodejs";

/*
 * Review invites (WP-4.8, DOQ-75).
 *
 *   GET    ?docId=   the note's live invites, for members (RLS decides).
 *   POST   { docId, to }   invites a reviewer by Stellar address or by the
 *          email of a Doqtri account with a passkey wallet. Admins and the
 *          owner of the note's workspace only (lib/signoff/invites.ts).
 *          Answers the invite, with the address the owner then names
 *          on-chain with add_reviewer from the vault.
 *   DELETE { docId, id }   withdraws an invite. Admins and the owner.
 *
 * Writes are the service role's, after the rules: no client can insert an
 * invite (backend migration 20261206110000_signoff_invites.sql). An invite
 * is never a sign-off; pages read those from the chain.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "no-store" };

/** Email lookups per inviter, and for everyone, per hour: enough to invite a team, too few to sweep emails. */
const EMAIL_LOOKUPS = { clientLimit: 20, globalLimit: 600, windowSeconds: 3600 };

type Row = {
  id: string;
  document_id: string;
  reviewer_address: string;
  invited_email: string | null;
  created_at: string;
};

const view = (row: Row): InviteView => ({
  id: row.id,
  documentId: row.document_id,
  reviewerAddress: row.reviewer_address,
  invitedEmail: row.invited_email,
  createdAt: row.created_at,
});

function refused(refusal: InviteRefusal) {
  const status = { BAD_TARGET: 400, NOT_ADMIN: 403, NOT_ANCHORED: 409, OWNER: 422, ALREADY_INVITED: 409, TOO_MANY: 409, NO_WALLET: 404 }[
    refusal.code
  ];
  return NextResponse.json({ error: refusal.message, code: refusal.code }, { status, headers: NO_STORE });
}

async function signedIn() {
  const session = await createSupabaseServerClient();
  const {
    data: { user },
  } = await session.auth.getUser();
  return { session, user };
}

function unavailable() {
  return NextResponse.json({ error: "Review sign-off isn't available on this network." }, { status: 404 });
}

export async function GET(request: Request) {
  if (!SIGNOFF_CONTRACT_ID) return unavailable();
  const { session, user } = await signedIn();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const docId = new URL(request.url).searchParams.get("docId") ?? "";
  if (!UUID.test(docId)) return NextResponse.json({ error: "Note not found" }, { status: 404 });

  const { data, error } = await session
    .from("signoff_invites")
    .select("id, document_id, reviewer_address, invited_email, created_at")
    .eq("document_id", docId)
    .is("revoked_at", null)
    .order("created_at");
  if (error) return NextResponse.json({ error: "Invites are unavailable right now." }, { status: 503, headers: NO_STORE });
  return NextResponse.json({ invites: (data as Row[]).map(view) }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  if (!SIGNOFF_CONTRACT_ID) return unavailable();
  const { user } = await signedIn();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  let body: { docId?: unknown; to?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Malformed request body" }, { status: 400 });
  }
  const docId = typeof body.docId === "string" ? body.docId : "";
  if (!UUID.test(docId)) return NextResponse.json({ error: "Note not found" }, { status: 404 });
  const target = parseInviteTarget(body.to);
  if ("code" in target) return refused(target);

  const admin = createSupabaseAdminClient();
  const member = await loadMemberDocument(admin, { userId: user.id, docId, minRole: "viewer" });
  if (!member.ok && member.reason === "error") return NextResponse.json({ error: member.message }, { status: 500 });
  if (!member.ok && member.reason === "not_found") return NextResponse.json({ error: "Note not found" }, { status: 404 });
  const role = member.ok ? member.role : (member.role ?? null);

  // Resolve the reviewer's address and account.
  let address: string;
  let inviteeUserId: string | null = null;
  if (target.kind === "email") {
    if (role !== "admin" && role !== "owner") return refused({ code: "NOT_ADMIN", message: "Only an admin of this workspace can invite reviewers." });
    const limit = await consumeRateLimit(admin, {
      scope: "signoff-invite-email",
      client: createHash("sha256").update(user.id).digest("hex").slice(0, 32),
      ...EMAIL_LOOKUPS,
    });
    if (!limit.ok) {
      return limit.reason === "limited"
        ? NextResponse.json({ error: "Too many email invites. Try again later." }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } })
        : NextResponse.json({ error: "Invites are unavailable right now." }, { status: 503 });
    }
    const { data, error } = await admin.rpc("signoff_wallet_for_email", { p_email: target.email, p_network: NETWORK });
    if (error) return NextResponse.json({ error: "Invites are unavailable right now." }, { status: 503 });
    const found = (Array.isArray(data) ? data[0] : data) as { user_id: string; address: string } | null | undefined;
    if (!found?.address) return refused(NO_WALLET_FOR_EMAIL);
    address = found.address;
    inviteeUserId = found.user_id;
  } else {
    address = target.address;
    const { data } = await admin.rpc("signoff_user_for_address", { p_address: address, p_network: NETWORK });
    inviteeUserId = typeof data === "string" ? data : null;
  }

  let chainOwner: string | null;
  try {
    chainOwner = (await DoqtriRegistry.readDocument(docId))?.owner ?? null;
  } catch {
    return NextResponse.json({ error: "The ledger could not be read. Try again in a moment." }, { status: 503 });
  }

  const { data: live, error: liveError } = await admin
    .from("signoff_invites")
    .select("reviewer_address")
    .eq("document_id", docId)
    .is("revoked_at", null);
  if (liveError) return NextResponse.json({ error: "Invites are unavailable right now." }, { status: 503 });

  const refusal = checkInvite({
    address,
    inviterRole: role,
    chainOwner,
    liveInvites: (live ?? []).map((r) => ({ reviewerAddress: String(r.reviewer_address) })),
  });
  if (refusal) return refused(refusal);

  const { data: row, error } = await admin
    .from("signoff_invites")
    .insert({
      document_id: docId,
      reviewer_address: address,
      invited_email: target.kind === "email" ? target.email : null,
      invitee_user_id: inviteeUserId,
      invited_by: user.id,
    })
    .select("id, document_id, reviewer_address, invited_email, created_at")
    .single();
  if (error) {
    // Two invites racing: the unique index keeps one.
    if (error.code === "23505") return refused({ code: "ALREADY_INVITED", message: "That reviewer is already invited." });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ invite: view(row as Row) }, { status: 201, headers: NO_STORE });
}

export async function DELETE(request: Request) {
  if (!SIGNOFF_CONTRACT_ID) return unavailable();
  const { user } = await signedIn();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  let body: { docId?: unknown; id?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Malformed request body" }, { status: 400 });
  }
  const docId = typeof body.docId === "string" ? body.docId : "";
  const id = typeof body.id === "string" ? body.id : "";
  if (!UUID.test(docId) || !UUID.test(id)) return NextResponse.json({ error: "Invite not found" }, { status: 404 });

  const admin = createSupabaseAdminClient();
  const member = await loadMemberDocument(admin, { userId: user.id, docId, minRole: "admin" });
  if (!member.ok) {
    if (member.reason === "forbidden") return refused({ code: "NOT_ADMIN", message: "Only an admin of this workspace can withdraw invites." });
    if (member.reason === "error") return NextResponse.json({ error: member.message }, { status: 500 });
    return NextResponse.json({ error: "Note not found" }, { status: 404 });
  }
  const { data, error } = await admin
    .from("signoff_invites")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("document_id", docId)
    .is("revoked_at", null)
    .select("id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "Invite not found" }, { status: 404 });
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
