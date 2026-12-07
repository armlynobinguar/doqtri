import { StrKey } from "@stellar/stellar-sdk";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { buildSep10Challenge, requestOrigin, sep10Config, verifySep10Challenge } from "@/lib/stellar/sep10";
import { sep45Config } from "@/lib/stellar/sep45";
import {
  CHALLENGE_RATE_LIMIT,
  consumeWebAuthNonce,
  newBinding,
  readBodyField,
  signWebAuthToken,
  TOKEN_RATE_LIMIT,
  webAuthAnswer as answer,
  webAuthLimited,
  webAuthPreflight,
  webAuthUnserved,
} from "@/lib/web-auth";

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
 * count cannot be read. The limits and the answers both web-auth endpoints
 * share live in lib/web-auth.ts.
 */

export function OPTIONS() {
  return webAuthPreflight();
}

export async function GET(request: Request) {
  const setup = sep10Config(process.env, requestOrigin(request.headers));
  if (!setup.ok) return webAuthUnserved("SEP-10", setup.reason);
  const { config } = setup;
  const refused = await webAuthLimited(createSupabaseAdminClient(), request, "sep10-challenge", CHALLENGE_RATE_LIMIT);
  if (refused) return refused;

  const params = new URL(request.url).searchParams;
  const account = params.get("account")?.trim() ?? "";
  if (StrKey.isValidContract(account)) {
    const served = sep45Config(process.env, requestOrigin(request.headers)).ok;
    return answer({ error: `Contract accounts (C…) sign in through SEP-45${served ? "" : ", which is not available yet"}.` }, 400);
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

export async function POST(request: Request) {
  const setup = sep10Config(process.env, requestOrigin(request.headers));
  if (!setup.ok) return webAuthUnserved("SEP-10", setup.reason);
  const { config } = setup;
  const refused = await webAuthLimited(createSupabaseAdminClient(), request, "sep10-token", TOKEN_RATE_LIMIT);
  if (refused) return refused;

  const transaction = (await readBodyField(request, "transaction"))?.trim();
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
