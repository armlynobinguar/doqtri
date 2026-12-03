import { StrKey } from "@stellar/stellar-sdk";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { consumeRateLimit, rateLimitClientKey } from "@/lib/rate-limit";
import {
  buildSep10Challenge,
  requestOrigin,
  sep10Config,
  verifySep10Challenge,
  type Sep10ConfigResult,
} from "@/lib/stellar/sep10";
import { consumeWebAuthNonce, newBinding, signWebAuthToken } from "@/lib/web-auth";

/**
 * SEP-10 web authentication (WP-4.8, DOQ-65), the WEB_AUTH_ENDPOINT that
 * stellar.toml advertises. Public: the proxy's matcher skips /api/, and
 * wallets on other origins call it, so it answers CORS.
 *
 *   GET  ?account=G…[&home_domain=…]  → { transaction, network_passphrase }
 *   POST { transaction } (JSON or form) → { token }
 *
 * 404 while STELLAR_WEB_AUTH_SEP10 is off, 503 while it is on but the
 * signing key pair is missing or mismatched; the app then signs in through
 * SEP-53 (lib/wallet-session.ts). The token is traded for a Supabase session
 * at POST /api/auth/wallet/session, which also needs the binding cookie GET
 * sets (lib/web-auth.ts). client_domain is not supported and is ignored, as
 * SEP-10 allows; memo (shared accounts) is refused.
 *
 * Home domain, web_auth_domain and the token's `iss` follow the host serving
 * the request when it is one of this deployment's (lib/stellar/sep10.ts
 * requestOrigin), so a preview signs for its own host.
 *
 * Limits per minute, per caller address and in total (consume_rate_limit(),
 * as POST /api/mindmap-links/status): 429 with Retry-After, 503 when the
 * count cannot be read.
 */

const CHALLENGE_RATE_LIMIT = { clientLimit: 20, globalLimit: 600, windowSeconds: 60 } as const;
const TOKEN_RATE_LIMIT = { clientLimit: 10, globalLimit: 300, windowSeconds: 60 } as const;

const CORS = { "Access-Control-Allow-Origin": "*" };
const HEADERS = { ...CORS, "Cache-Control": "no-store" };

const answer = (body: object, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...HEADERS, ...headers } });

function unserved(result: Exclude<Sep10ConfigResult, { ok: true }>): Response {
  return result.reason === "off"
    ? answer({ error: "SEP-10 is not enabled on this server." }, 404)
    : answer({ error: "SEP-10 is not configured on this server." }, 503);
}

/** Null when the request may go on, else the 429 or 503 to answer. */
async function limited(
  request: Request,
  scope: string,
  limits: { clientLimit: number; globalLimit: number; windowSeconds: number },
): Promise<Response | null> {
  const limit = await consumeRateLimit(createSupabaseAdminClient(), {
    scope,
    client: rateLimitClientKey(request.headers),
    ...limits,
  });
  if (limit.ok) return null;
  return limit.reason === "limited"
    ? answer({ error: "Too many requests." }, 429, { "Retry-After": String(limit.retryAfterSeconds) })
    : answer({ error: "Sign-in is unavailable right now. Try again." }, 503);
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...CORS, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" },
  });
}

export async function GET(request: Request) {
  const setup = sep10Config(process.env, requestOrigin(request.headers));
  if (!setup.ok) return unserved(setup);
  const { config } = setup;
  const refused = await limited(request, "sep10-challenge", CHALLENGE_RATE_LIMIT);
  if (refused) return refused;

  const params = new URL(request.url).searchParams;
  const account = params.get("account")?.trim() ?? "";
  if (StrKey.isValidContract(account)) {
    return answer({ error: "Contract accounts (C…) sign in through SEP-45, which is not available yet." }, 400);
  }
  if (!StrKey.isValidEd25519PublicKey(account)) {
    return answer({ error: "account must be a Stellar account ID (G…)." }, 400);
  }
  if (params.get("memo")) return answer({ error: "memo is not supported." }, 400);
  const homeDomain = params.get("home_domain");
  if (homeDomain && homeDomain !== config.homeDomain) {
    return answer({ error: `home_domain must be ${config.homeDomain}.` }, 400);
  }

  const binding = newBinding();
  return answer(
    { transaction: buildSep10Challenge(config, account, binding.hash), network_passphrase: config.networkPassphrase },
    200,
    { "Set-Cookie": binding.cookie },
  );
}

async function readTransaction(request: Request): Promise<string | null> {
  const type = request.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const body = (await request.json()) as { transaction?: unknown };
      return typeof body?.transaction === "string" ? body.transaction : null;
    }
    if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
      const value = (await request.formData()).get("transaction");
      return typeof value === "string" ? value : null;
    }
  } catch {
    return null;
  }
  return null;
}

export async function POST(request: Request) {
  const setup = sep10Config(process.env, requestOrigin(request.headers));
  if (!setup.ok) return unserved(setup);
  const { config } = setup;
  const refused = await limited(request, "sep10-token", TOKEN_RATE_LIMIT);
  if (refused) return refused;

  const transaction = (await readTransaction(request))?.trim();
  if (!transaction) return answer({ error: "transaction is required." }, 400);

  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return answer({ error: "Server is not configured" }, 500);

  const verified = verifySep10Challenge(transaction, config);
  if (!verified.ok) return answer({ error: verified.error }, 400);

  const use = await consumeWebAuthNonce(createSupabaseAdminClient(), `sep10:${verified.challengeHash}`, verified.expiresAt);
  if (use === "unavailable") return answer({ error: "Sign-in is unavailable right now. Try again." }, 503);
  if (use === "used") return answer({ error: "This challenge has already been used. Request a new one." }, 400);

  const { token } = signWebAuthToken({ iss: config.issuer, sub: verified.account, bnd: verified.bindingHash }, secret);
  return answer({ token });
}
