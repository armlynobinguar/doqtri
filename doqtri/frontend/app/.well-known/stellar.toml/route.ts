import { clean, CONTRACT_ID, NETWORK_PASSPHRASE, SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import { buildStellarToml } from "@/lib/stellar/stellar-toml";
import { sep10Config } from "@/lib/stellar/sep10";
import { SITE_URL } from "@/lib/site-url";

const on = (raw: string | undefined) => ["1", "true"].includes(clean(raw).toLowerCase());

/**
 * GET /.well-known/stellar.toml (SEP-1; WP-4.8, DOQ-60). Public: the proxy's
 * matcher skips /.well-known/, so no session is read and nothing redirects.
 * NETWORK_PASSPHRASE and the contract IDs are NEXT_PUBLIC_, so changing them
 * needs a rebuild; the STELLAR_WEB_AUTH_* values only a redeploy.
 * WEB_AUTH_ENDPOINT appears only while /api/auth/sep10 serves challenges:
 * the flag on and the signing secret matching the key (DOQ-65).
 */
export function GET() {
  const body = buildStellarToml({
    networkPassphrase: NETWORK_PASSPHRASE,
    siteUrl: SITE_URL,
    signingKey: clean(process.env.STELLAR_WEB_AUTH_SIGNING_KEY),
    sep10: sep10Config().ok,
    sep45: on(process.env.STELLAR_WEB_AUTH_SEP45),
    webAuthContractId: clean(process.env.STELLAR_WEB_AUTH_CONTRACT_ID),
    registryContractId: CONTRACT_ID,
    signoffContractId: SIGNOFF_CONTRACT_ID,
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      // SEP-1: wallets on other origins fetch this from the browser.
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300",
    },
  });
}
