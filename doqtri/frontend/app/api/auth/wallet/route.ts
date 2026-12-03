import { isStellarPublicKey } from "@/lib/wallet-auth";
import { verifyWalletChallenge } from "@/lib/wallet-challenge";
import { openWalletSession } from "@/lib/wallet-session-server";

/**
 * Bridge Stellar wallet → Supabase session, SEP-53 path.
 *
 * The caller must prove it controls the wallet: `token` comes from
 * POST /api/auth/wallet/challenge and `signature` is the wallet's SEP-53
 * signature of that challenge's message. An address alone is public
 * information and never opens a session.
 *
 * Once STELLAR_WEB_AUTH_SEP10=1 the app signs in through SEP-10 instead
 * (GET/POST /api/auth/sep10, then POST /api/auth/wallet/session; WP-4.8,
 * DOQ-65). This path stays for one release as the fallback while SEP-10 is
 * off or unconfigured. The user create/repair logic both share lives in
 * lib/wallet-session-server.ts.
 */
export async function POST(request: Request) {
  let body: { address?: string; token?: string; signature?: string };
  try {
    body = (await request.json()) as { address?: string; token?: string; signature?: string };
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const address = body.address?.trim();
  if (!address || !isStellarPublicKey(address)) {
    return Response.json({ error: "Invalid Stellar address" }, { status: 400 });
  }

  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return Response.json({ error: "Server is not configured" }, { status: 500 });
  if (!body.token || !body.signature) {
    return Response.json({ error: "Sign the login message with your wallet to continue." }, { status: 401 });
  }
  const proof = verifyWalletChallenge({ address, token: body.token, signature: body.signature }, secret);
  if (!proof.ok) {
    const error =
      proof.reason === "expired"
        ? "The login request expired. Connect your wallet again."
        : "Wallet signature could not be verified.";
    return Response.json({ error }, { status: 401 });
  }

  return openWalletSession(address);
}
