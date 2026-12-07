import { createHash } from "node:crypto";
import { after, NextResponse } from "next/server";
import { consumeRateLimit } from "@/lib/rate-limit";
import { isAcceptedEvent, isDeliveryId, planEvent, repoOf } from "@/lib/github/webhook-events";
import { defaultDeps, deliveryStatus, processRecheck, type Connection, type ProcessorDeps } from "@/lib/github/webhook-processor";
import { appSecret, connectionSecret, verifySignature } from "@/lib/github/webhook-signature";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
/** Room for after(): a bot write waits for a ledger to include it. */
export const maxDuration = 60;

/*
 * GitHub webhook for auto-verify (WP-4.8, DOQ-76).
 *
 *   POST /api/github/webhook?c=<connection id>   a repository webhook
 *   POST /api/github/webhook                      a GitHub App
 *
 * In order, before anything is read from the payload:
 *   1. a body over 1 MB is refused (413);
 *   2. an event other than ping, pull_request, check_suite or status is
 *      refused (400), and so is a malformed X-GitHub-Delivery;
 *   3. X-Hub-Signature-256 must match, in constant time, under the
 *      connection's derived secret (?c=) or the App's secret (401);
 *   4. deliveries are rate-limited per repository (429);
 *   5. the delivery id is recorded, and one seen before is answered 200
 *      "duplicate" without doing anything: a replay, or GitHub's redelivery
 *      of one already processed, changes nothing. Only a delivery whose
 *      run ended in an error (GitHub or the ledger unreachable) is run
 *      again when GitHub redelivers it.
 * Then it answers 202 and works after the response (after()), because a
 * bot write waits for the ledger and GitHub gives a hook 10 seconds. The
 * outcome lands in the delivery log (Settings → GitHub).
 */

const MAX_BODY = 1_048_576;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMITS = { clientLimit: 120, globalLimit: 1200, windowSeconds: 60 };

type Deps = { admin: ReturnType<typeof createSupabaseAdminClient>; processor: ProcessorDeps; schedule: (task: () => Promise<void>) => void };

function makeDeps(): Deps {
  const admin = createSupabaseAdminClient();
  return { admin, processor: defaultDeps(admin), schedule: (task) => after(task) };
}

const answer = (body: object, status: number) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

type ConnectionRow = { id: string; workspace_id: string; repo: string };
const toConnection = (r: ConnectionRow): Connection => ({ id: r.id, workspaceId: r.workspace_id, repo: r.repo });

export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return answer({ error: "Payload too large" }, 413);

  const event = request.headers.get("x-github-event");
  if (!isAcceptedEvent(event)) return answer({ error: `Unknown event ${JSON.stringify(event ?? "")}: subscribe to pull_request, check_suite and status only.` }, 400);
  const deliveryId = request.headers.get("x-github-delivery");
  if (!isDeliveryId(deliveryId)) return answer({ error: "Missing or malformed X-GitHub-Delivery" }, 400);
  const signature = request.headers.get("x-hub-signature-256");

  const { admin, processor, schedule } = makeDeps();
  const connectionId = new URL(request.url).searchParams.get("c");

  // Which secret, and so which connections, this delivery is for.
  let connections: Connection[];
  if (connectionId) {
    const secret = UUID.test(connectionId) ? connectionSecret(connectionId) : null;
    if (!secret || !verifySignature(raw, signature, secret)) return answer({ error: "Bad signature" }, 401);
    const { data, error } = await admin
      .from("github_repo_connections")
      .select("id, workspace_id, repo")
      .eq("id", connectionId)
      .is("revoked_at", null)
      .maybeSingle();
    if (error) return answer({ error: "Unavailable" }, 503);
    if (!data) return answer({ error: "This connection was removed in Doqtri." }, 410);
    connections = [toConnection(data as ConnectionRow)];
  } else {
    const secret = appSecret();
    if (!secret || !verifySignature(raw, signature, secret)) return answer({ error: "Bad signature" }, 401);
    connections = [];
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return answer({ error: "Malformed JSON" }, 400);
  }
  const repo = repoOf(payload);
  if (connectionId && repo && connections[0].repo !== repo) {
    // A hook installed on another repository than the one connected.
    return answer({ error: `This hook is connected to ${connections[0].repo}, not ${repo}.` }, 422);
  }
  if (!connectionId && repo) {
    const { data, error } = await admin.from("github_repo_connections").select("id, workspace_id, repo").eq("repo", repo).is("revoked_at", null);
    if (error) return answer({ error: "Unavailable" }, 503);
    connections = ((data ?? []) as ConnectionRow[]).map(toConnection);
  }

  const limit = await consumeRateLimit(admin, {
    scope: "github-webhook",
    client: createHash("sha256").update(repo ?? connectionId ?? "unknown").digest("hex").slice(0, 32),
    ...LIMITS,
  });
  if (!limit.ok) {
    return limit.reason === "limited"
      ? NextResponse.json({ error: "Too many deliveries" }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } })
      : answer({ error: "Unavailable" }, 503);
  }

  const plan = planEvent(event, payload);
  const { error: recordError } = await admin.from("github_webhook_deliveries").insert({
    delivery_id: deliveryId,
    connection_id: connections[0]?.id ?? null,
    repo,
    event,
    action: typeof (payload as { action?: unknown })?.action === "string" ? (payload as { action: string }).action : null,
    status: plan.kind === "recheck" ? "processing" : "ignored",
    detail: plan.kind === "ping" ? "ping" : plan.reason,
  });
  if (recordError) {
    if (recordError.code !== "23505") return answer({ error: "Unavailable" }, 503);
    // Seen before. Only a delivery whose run ended in an error is taken up
    // again (GitHub's "Redeliver", or its own retry): claimed atomically, so
    // two redeliveries can't both run it. Anything else is a replay.
    const { data: claimed } = await admin
      .from("github_webhook_deliveries")
      .update({ status: "processing", detail: "redelivered after an error" })
      .eq("delivery_id", deliveryId)
      .eq("status", "error")
      .select("delivery_id");
    if (!claimed?.length || plan.kind !== "recheck") return answer({ ok: true, duplicate: true }, 200);
  }

  if (plan.kind !== "recheck") return answer({ ok: true, delivery: deliveryId, [plan.kind]: true }, 200);
  if (!connections.length) {
    await admin.from("github_webhook_deliveries").update({ status: "ignored", detail: `${repo} isn't connected to any workspace` }).eq("delivery_id", deliveryId);
    return answer({ ok: true, delivery: deliveryId, ignored: true }, 200);
  }

  schedule(async () => {
    const outcomes = await processRecheck(plan, connections, deliveryId, processor).catch((e) => [
      { doc: "", node: "", pr: 0, result: "error" as const, reason: e instanceof Error ? e.message : "failed" },
    ]);
    await admin
      .from("github_webhook_deliveries")
      .update({ status: deliveryStatus(outcomes), outcome: outcomes })
      .eq("delivery_id", deliveryId);
  });
  return answer({ ok: true, delivery: deliveryId, accepted: true }, 202);
}
