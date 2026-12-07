import { StrKey } from "@stellar/stellar-sdk";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { requestOrigin } from "@/lib/stellar/sep10";
import { buildSep45Challenge, readSep45Challenge, sep45Config, sep45LatestLedger, simulateSep45 } from "@/lib/stellar/sep45";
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
 * SEP-45 web authentication for contract accounts (WP-4.8, DOQ-66), the
 * WEB_AUTH_FOR_CONTRACTS_ENDPOINT that stellar.toml advertises. Public and
 * CORS-enabled, like the SEP-10 endpoint beside it.
 *
 *   GET  ?account=C…[&home_domain=…]              → { authorization_entries, network_passphrase }
 *   POST { authorization_entries } (JSON or form) → { token }
 *
 * 404 while STELLAR_WEB_AUTH_SEP45 is off, 503 while it is on but the
 * signing key pair or STELLAR_WEB_AUTH_CONTRACT_ID is not set up, the
 * contract does not run the reference wasm, or the Soroban RPC cannot be
 * read. The checks are in lib/stellar/sep45.ts. client_domain is not
 * supported and is ignored, as SEP-45 allows.
 *
 * A token is answered to any contract account whose own code accepts the
 * signature; whether that account is a Doqtri wallet is decided at
 * POST /api/auth/wallet/session, so neither answer here depends on who has an
 * account. One message covers every refused set of entries.
 *
 * Limits per minute, per caller address and in total, the SEP-10 endpoint's
 * (lib/web-auth.ts): 429 with Retry-After, 503 when the count cannot be read.
 */

const UNAVAILABLE = "Sign-in is unavailable right now. Try again.";
/** SEP-45's own wording. It never says which check failed. */
const INVALID = "The provided authorization entries are not valid.";

export function OPTIONS() {
  return webAuthPreflight();
}

export async function GET(request: Request) {
  const setup = sep45Config(process.env, requestOrigin(request.headers));
  if (!setup.ok) return webAuthUnserved("SEP-45", setup.reason);
  const { config } = setup;
  const refused = await webAuthLimited(createSupabaseAdminClient(), request, "sep45-challenge", CHALLENGE_RATE_LIMIT);
  if (refused) return refused;

  const params = new URL(request.url).searchParams;
  const account = params.get("account")?.trim() ?? "";
  if (StrKey.isValidEd25519PublicKey(account)) {
    return answer({ error: "Classic accounts (G…) sign in through SEP-10." }, 400);
  }
  if (!StrKey.isValidContract(account)) {
    return answer({ error: "account must be a contract account ID (C…)." }, 400);
  }
  const homeDomain = params.get("home_domain");
  if (homeDomain && homeDomain !== config.homeDomain) {
    return answer({ error: `home_domain must be ${config.homeDomain}.` }, 400);
  }

  const latestLedger = await sep45LatestLedger(config);
  if (latestLedger === null) return answer({ error: UNAVAILABLE }, 503);

  const binding = newBinding();
  return answer(
    {
      authorization_entries: await buildSep45Challenge(config, account, binding.hash, latestLedger),
      network_passphrase: config.networkPassphrase,
    },
    200,
    { "Set-Cookie": binding.cookie },
  );
}

export async function POST(request: Request) {
  const setup = sep45Config(process.env, requestOrigin(request.headers));
  if (!setup.ok) return webAuthUnserved("SEP-45", setup.reason);
  const { config } = setup;
  const admin = createSupabaseAdminClient();
  const refused = await webAuthLimited(admin, request, "sep45-token", TOKEN_RATE_LIMIT);
  if (refused) return refused;

  const entries = (await readBodyField(request, "authorization_entries"))?.trim();
  if (!entries) return answer({ error: "authorization_entries is required." }, 400);

  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return answer({ error: "Server is not configured" }, 500);

  const challenge = readSep45Challenge(entries, config);
  if (!challenge.ok) {
    return answer({ error: challenge.reason === "expired" ? "The challenge has expired." : INVALID }, 400);
  }
  const simulated = await simulateSep45(config, challenge);
  if (simulated === "unavailable") return answer({ error: UNAVAILABLE }, 503);
  if (simulated === "refused") return answer({ error: INVALID }, 400);

  // Spent only once the wallet's signature held, so a failed attempt can be signed again.
  const use = await consumeWebAuthNonce(admin, `sep45:${challenge.nonce}`, challenge.expiresAt);
  if (use === "unavailable") return answer({ error: UNAVAILABLE }, 503);
  if (use === "used") return answer({ error: "This challenge has already been used. Request a new one." }, 400);

  const { token } = signWebAuthToken({ iss: config.issuer, sub: challenge.account, bnd: challenge.bindingHash }, secret);
  return answer({ token });
}
