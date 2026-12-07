import { NextResponse } from "next/server";
import { botAddress } from "@/lib/github/bot";
import { parseRepo, webhookSetup, type DeliveryView } from "@/lib/github/connections";
import { appSecret } from "@/lib/github/webhook-signature";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/*
 * A workspace's GitHub connections for auto-verify (WP-4.8, DOQ-76).
 *
 *   GET    ?workspaceId=   connected repos, the 30 latest deliveries, and the
 *                          bot's address; admins also get each repo's
 *                          webhook setup (payload URL and secret).
 *   POST   { workspaceId, repo }   connects a repo. Admins and the owner.
 *   DELETE { workspaceId, id }    disconnects it: its webhook is refused (410)
 *                                 from then on. Admins and the owner.
 *
 * Reads go through the session client (RLS: members of the workspace);
 * writes are the service role's, after the role check.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "no-store" };
/** Repositories per workspace. */
const MAX_CONNECTIONS = 20;

async function caller() {
  const session = await createSupabaseServerClient();
  const {
    data: { user },
  } = await session.auth.getUser();
  return { session, user };
}

async function isAdmin(session: Awaited<ReturnType<typeof createSupabaseServerClient>>, workspaceId: string): Promise<boolean> {
  const { data } = await session.rpc("is_workspace_member", { p_workspace_id: workspaceId, p_min_role: "admin" });
  return data === true;
}

function origin(request: Request): string | undefined {
  // The site's own origin by default (lib/site-url.ts); a preview sets NEXT_PUBLIC_SITE_URL.
  return process.env.NEXT_PUBLIC_SITE_URL ? undefined : new URL(request.url).origin;
}

export async function GET(request: Request) {
  const { session, user } = await caller();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "";
  if (!UUID.test(workspaceId)) return NextResponse.json({ error: "Workspace not found" }, { status: 404 });

  const [{ data: connections, error }, admin] = await Promise.all([
    session.from("github_repo_connections").select("id, repo, mode, created_at").eq("workspace_id", workspaceId).is("revoked_at", null).order("created_at"),
    isAdmin(session, workspaceId),
  ]);
  if (error) return NextResponse.json({ error: "GitHub connections are unavailable right now." }, { status: 503, headers: NO_STORE });
  const ids = (connections ?? []).map((c) => c.id as string);
  const { data: deliveries } = ids.length
    ? await session
        .from("github_webhook_deliveries")
        .select("delivery_id, repo, event, action, received_at, status, detail, outcome")
        .in("connection_id", ids)
        .order("received_at", { ascending: false })
        .limit(30)
    : { data: [] };

  return NextResponse.json(
    {
      admin,
      bot: botAddress(),
      appConfigured: appSecret() !== null,
      connections: (connections ?? []).map((c) => ({
        id: c.id,
        repo: c.repo,
        mode: c.mode,
        createdAt: c.created_at,
        ...(admin ? { setup: webhookSetup(String(c.id), origin(request)) } : {}),
      })),
      deliveries: (deliveries ?? []).map(
        (d): DeliveryView => ({
          deliveryId: d.delivery_id,
          repo: d.repo,
          event: d.event,
          action: d.action,
          receivedAt: d.received_at,
          status: d.status,
          detail: d.detail,
          outcome: Array.isArray(d.outcome) ? d.outcome : [],
        }),
      ),
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const { session, user } = await caller();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  let body: { workspaceId?: unknown; repo?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Malformed request body" }, { status: 400 });
  }
  const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : "";
  if (!UUID.test(workspaceId)) return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
  const repo = parseRepo(body.repo);
  if (!repo) return NextResponse.json({ error: "Enter a repository as owner/name or its github.com URL." }, { status: 400 });
  if (!(await isAdmin(session, workspaceId))) {
    return NextResponse.json({ error: "Only an admin of this workspace can connect a repository." }, { status: 403 });
  }

  const admin = createSupabaseAdminClient();
  const { count } = await admin
    .from("github_repo_connections")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .is("revoked_at", null);
  if ((count ?? 0) >= MAX_CONNECTIONS) {
    return NextResponse.json({ error: `A workspace can connect at most ${MAX_CONNECTIONS} repositories.` }, { status: 409 });
  }
  const { data, error } = await admin
    .from("github_repo_connections")
    .insert({ workspace_id: workspaceId, repo, created_by: user.id, mode: "webhook" })
    .select("id, repo, mode, created_at")
    .single();
  if (error) {
    if (error.code === "23505") return NextResponse.json({ error: `${repo} is already connected.` }, { status: 409 });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json(
    { connection: { id: data.id, repo: data.repo, mode: data.mode, createdAt: data.created_at, setup: webhookSetup(String(data.id), origin(request)) } },
    { status: 201, headers: NO_STORE },
  );
}

export async function DELETE(request: Request) {
  const { session, user } = await caller();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  let body: { workspaceId?: unknown; id?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Malformed request body" }, { status: 400 });
  }
  const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : "";
  const id = typeof body.id === "string" ? body.id : "";
  if (!UUID.test(workspaceId) || !UUID.test(id)) return NextResponse.json({ error: "Connection not found" }, { status: 404 });
  if (!(await isAdmin(session, workspaceId))) {
    return NextResponse.json({ error: "Only an admin of this workspace can disconnect a repository." }, { status: 403 });
  }
  const { data, error } = await createSupabaseAdminClient()
    .from("github_repo_connections")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("workspace_id", workspaceId)
    .is("revoked_at", null)
    .select("id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "Connection not found" }, { status: 404 });
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
