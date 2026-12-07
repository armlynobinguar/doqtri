import { clean, CONTRACT_ID, NETWORK_PASSPHRASE, SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import { buildStellarToml } from "@/lib/stellar/stellar-toml";
import { sep10Config } from "@/lib/stellar/sep10";
import { sep45Config } from "@/lib/stellar/sep45";
import { SITE_URL } from "@/lib/site-url";

/**
 * GET /.well-known/stellar.toml (SEP-1; WP-4.8, DOQ-60). Public: the proxy's
 * matcher skips /.well-known/, so no session is read and nothing redirects.
 * NETWORK_PASSPHRASE and the contract IDs are NEXT_PUBLIC_, so changing them
 * needs a rebuild; the STELLAR_WEB_AUTH_* values only a redeploy.
 * WEB_AUTH_ENDPOINT appears only while /api/auth/sep10 serves challenges:
 * the flag on and the signing secret matching the key (DOQ-65).
 * WEB_AUTH_FOR_CONTRACTS_ENDPOINT and WEB_AUTH_CONTRACT_ID appear only while
 * SEP-45 is configured: its flag on, the same key pair, and
 * STELLAR_WEB_AUTH_CONTRACT_ID a contract ID (DOQ-66). The ledger is not
 * read here, so the endpoint can still answer 503 (not the reference
 * contract, RPC down) while the file names it.
 */
export function GET() {
  const sep45 = sep45Config();
  const body = buildStellarToml({
    networkPassphrase: NETWORK_PASSPHRASE,
    siteUrl: SITE_URL,
    signingKey: clean(process.env.STELLAR_WEB_AUTH_SIGNING_KEY),
    sep10: sep10Config().ok,
    sep45: sep45.ok,
    webAuthContractId: sep45.ok ? sep45.config.contractId : undefined,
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
