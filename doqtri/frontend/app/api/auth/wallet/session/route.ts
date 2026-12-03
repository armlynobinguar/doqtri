import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { SEP10_ISSUER } from "@/lib/stellar/sep10";
import { isStellarPublicKey } from "@/lib/wallet-auth";
import { openWalletSession } from "@/lib/wallet-session-server";
import { consumeWebAuthNonce, verifyWebAuthToken } from "@/lib/web-auth";

/**
 * POST /api/auth/wallet/session { token } (WP-4.8, DOQ-65): trades a web-auth
 * JWT from POST /api/auth/sep10 for the Supabase session of its `sub`, the
 * same user the SEP-53 route opens for that address (lib/wallet-session-server.ts).
 * Answers `{ address, access_token, refresh_token }`.
 *
 * Kept apart from the SEP-10 endpoint so that endpoint answers exactly what
 * SEP-10 specifies, and so SEP-45 (DOQ-66) can hand its own tokens here.
 * Each token opens one session: its `jti` is used once.
 */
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

  const checked = verifyWebAuthToken(body.token, { iss: SEP10_ISSUER }, secret);
  if (!checked.ok) {
    const error = checked.reason === "expired" ? "The sign-in expired. Connect your wallet again." : "Sign-in token is not valid.";
    return Response.json({ error }, { status: 401 });
  }
  const address = checked.claims.sub;
  // Wallet users are keyed by G… address; a C… subject waits for DOQ-66.
  if (!isStellarPublicKey(address)) return Response.json({ error: "Sign-in token is not valid." }, { status: 401 });

  const use = await consumeWebAuthNonce(createSupabaseAdminClient(), `jwt:${checked.claims.jti}`, new Date(checked.claims.exp * 1000));
  if (use === "unavailable") return Response.json({ error: "Sign-in is unavailable right now. Try again." }, { status: 503 });
  if (use === "used") return Response.json({ error: "This sign-in was already used. Connect your wallet again." }, { status: 401 });

  return openWalletSession(address);
}
