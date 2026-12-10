import { timingSafeEqual } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { MAX_RECORD_BYTES, keeperContext, parseKeeperRecord, recordKeeperRun } from "@/lib/ops/keeper-runs";
import { logError } from "@/lib/log-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Bearer KEEPER_APP_TOKEN, compared in constant time; refused when the token is unset. */
function authorized(request: Request): boolean {
  const token = process.env.KEEPER_APP_TOKEN?.trim();
  if (!token) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The storage keeper's side of the app (keeper/, WP-4.8, DOQ-77), for the
 * scheduled workflow only (`Authorization: Bearer $KEEPER_APP_TOKEN`).
 *
 * GET ?network=testnet|mainnet: what a run needs before it starts, the
 * network's passkey wallet addresses (public on the ledger) and the keeper's
 * fees of the last 24 hours, for its daily cap.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const network = new URL(request.url).searchParams.get("network");
  if (network !== "testnet" && network !== "mainnet") return Response.json({ error: "Unknown network." }, { status: 400 });
  try {
    return Response.json(await keeperContext(createSupabaseAdminClient(), network), { headers: NO_STORE });
  } catch (error) {
    logError("[ops/keeper] context failed", error);
    return Response.json({ error: "The keeper's context couldn't be read." }, { status: 503 });
  }
}

/**
 * POST a run's record (keeper/src/report.mjs runRecord): stored in
 * keeper_runs, read by /admin/ops. 201 with the row id.
 */
export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_RECORD_BYTES) return Response.json({ error: "The record is too large." }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "The record is not JSON." }, { status: 400 });
  }
  const parsed = parseKeeperRecord(body);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
  try {
    const id = await recordKeeperRun(createSupabaseAdminClient(), parsed.row);
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    logError("[ops/keeper] record failed", error);
    return Response.json({ error: "The run couldn't be recorded." }, { status: 503 });
  }
}
