import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { consumeRateLimit, rateLimitClientKey } from "@/lib/rate-limit";
import { requestOrigin, sep10Issuer } from "@/lib/stellar/sep10";
import { isStellarPublicKey } from "@/lib/wallet-auth";
import { openWalletSession } from "@/lib/wallet-session-server";
import { bindingHash, consumeWebAuthNonce, readBindingCookie, verifyWebAuthToken } from "@/lib/web-auth";

/**
 * POST /api/auth/wallet/session { token } (WP-4.8, DOQ-65): trades a web-auth
 * JWT from POST /api/auth/sep10 for the Supabase session of its `sub`, the
 * same user the SEP-53 route opens for that address (lib/wallet-session-server.ts).
 * Answers `{ address, access_token, refresh_token }`.
 *
 * Kept apart from the SEP-10 endpoint so that endpoint answers exactly what
 * SEP-10 specifies, and so SEP-45 (DOQ-66) can hand its own tokens here.
 *
 * Only for the app's own flow: the token's `bnd` must match the binding
 * cookie the app's GET of the challenge set (lib/web-auth.ts), and its `iss`
 * must be this host's endpoint. Each token opens one session: its `jti` is
 * used once. Limits per minute, per caller address and in total: 429 with
 * Retry-After, 503 when the count cannot be read.
 */

const SESSION_RATE_LIMIT = { clientLimit: 10, globalLimit: 300, windowSeconds: 60 } as const;

const INVALID = "Sign-in token is not valid.";

export async function POST(request: Request) {
  let body: { token?: unknown };
  try {
    body = (await request.json()) as { token?: unknown };
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (typeof body?.token !== "string" || !body.token) {
    return Response.json({ error: "token is required." }, { status: 400 });
  }

  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return Response.json({ error: "Server is not configured" }, { status: 500 });

  const admin = createSupabaseAdminClient();
  const limit = await consumeRateLimit(admin, {
    scope: "web-auth-session",
    client: rateLimitClientKey(request.headers),
    ...SESSION_RATE_LIMIT,
  });
  if (!limit.ok) {
    return limit.reason === "limited"
      ? Response.json({ error: "Too many requests." }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } })
      : Response.json({ error: "Sign-in is unavailable right now. Try again." }, { status: 503 });
  }

  const checked = verifyWebAuthToken(body.token, { iss: sep10Issuer(requestOrigin(request.headers)) }, secret);
  if (!checked.ok) {
    const error = checked.reason === "expired" ? "The sign-in expired. Connect your wallet again." : INVALID;
    return Response.json({ error }, { status: 401 });
  }
  const { sub: address, bnd, jti, exp } = checked.claims;
  // Wallet users are keyed by G… address; a C… subject waits for DOQ-66.
  if (!isStellarPublicKey(address)) return Response.json({ error: INVALID }, { status: 401 });
  const cookie = readBindingCookie(request.headers);
  if (!bnd || !cookie || bindingHash(cookie).toString("hex") !== bnd) {
    return Response.json({ error: "Sign in from this site to continue." }, { status: 401 });
  }

  // The jti is spent before the session opens: a failure after this point
  // costs the user a retry, never lets the same token open a second session.
  const use = await consumeWebAuthNonce(admin, `jwt:${jti}`, new Date(exp * 1000));
  if (use === "unavailable") return Response.json({ error: "Sign-in is unavailable right now. Try again." }, { status: 503 });
  if (use === "used") return Response.json({ error: "This sign-in was already used. Connect your wallet again." }, { status: 401 });

  return openWalletSession(address);
}
