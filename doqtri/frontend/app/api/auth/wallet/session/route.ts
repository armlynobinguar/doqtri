import { StrKey } from "@stellar/stellar-sdk";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { consumeRateLimit, rateLimitClientKey } from "@/lib/rate-limit";
import { requestOrigin, sep10Issuer } from "@/lib/stellar/sep10";
import { sep45Config, sep45Issuer } from "@/lib/stellar/sep45";
import { isStellarPublicKey } from "@/lib/wallet-auth";
import { openSmartWalletSession, openWalletSession } from "@/lib/wallet-session-server";
import { bindingHash, consumeWebAuthNonce, readBindingCookie, verifyWebAuthToken } from "@/lib/web-auth";

/**
 * POST /api/auth/wallet/session { token } (WP-4.8, DOQ-65 and DOQ-66): trades
 * a web-auth JWT for a Supabase session. Answers
 * `{ address, access_token, refresh_token }`.
 *
 *   from POST /api/auth/sep10, `sub` a G… account: the wallet user the
 *     SEP-53 route opens for that address
 *   from POST /api/auth/sep45, `sub` a C… passkey wallet: the email account
 *     that owns the wallet (smart_wallets). An address that is nobody's
 *     wallet gets the answer of any other invalid token
 *
 * Both are in lib/wallet-session-server.ts. The token's `iss` says which
 * endpoint signed it, and each endpoint's tokens open only its own kind of
 * account. Kept apart from those endpoints so they answer exactly what their
 * SEPs specify.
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

  const origin = requestOrigin(request.headers);
  let checked = verifyWebAuthToken(body.token, { iss: sep10Issuer(origin) }, secret);
  // A SEP-45 token is taken only while SEP-45 is configured, and only for a C… subject.
  const contract = !checked.ok && checked.reason === "wrong-issuer" && sep45Config(process.env, origin).ok;
  if (contract) checked = verifyWebAuthToken(body.token, { iss: sep45Issuer(origin) }, secret);
  if (!checked.ok) {
    const error = checked.reason === "expired" ? "The sign-in expired. Connect your wallet again." : INVALID;
    return Response.json({ error }, { status: 401 });
  }
  const { sub: address, bnd, jti, exp } = checked.claims;
  if (!(contract ? StrKey.isValidContract(address) : isStellarPublicKey(address))) {
    return Response.json({ error: INVALID }, { status: 401 });
  }
  const cookie = readBindingCookie(request.headers);
  if (!bnd || !cookie || bindingHash(cookie).toString("hex") !== bnd) {
    return Response.json({ error: "Sign in from this site to continue." }, { status: 401 });
  }

  // The jti is spent before the session opens: a failure after this point
  // costs the user a retry, never lets the same token open a second session.
  const use = await consumeWebAuthNonce(admin, `jwt:${jti}`, new Date(exp * 1000));
  if (use === "unavailable") return Response.json({ error: "Sign-in is unavailable right now. Try again." }, { status: 503 });
  if (use === "used") return Response.json({ error: "This sign-in was already used. Connect your wallet again." }, { status: 401 });

  if (!contract) return openWalletSession(address);
  // Nobody's wallet: the same answer as any other invalid token.
  return (await openSmartWalletSession(address)) ?? Response.json({ error: INVALID }, { status: 401 });
}
