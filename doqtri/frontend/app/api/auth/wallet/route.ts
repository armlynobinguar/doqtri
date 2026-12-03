import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { isStellarPublicKey } from "@/lib/wallet-auth";
import { CHALLENGE_TTL_MS, verifyWalletChallenge } from "@/lib/wallet-challenge";
import { openWalletSession } from "@/lib/wallet-session-server";
import { consumeWebAuthNonce } from "@/lib/web-auth";

/**
 * Bridge Stellar wallet → Supabase session, SEP-53 path.
 *
 * The caller must prove it controls the wallet: `token` comes from
 * POST /api/auth/wallet/challenge and `signature` is the wallet's SEP-53
 * signature of that challenge's message. An address alone is public
 * information and never opens a session. Each challenge works once
 * (consume_web_auth_nonce(), DOQ-65): a captured token and signature cannot
 * be replayed while the challenge is still live.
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
  // Held for the longest a challenge can still be live; consumeWebAuthNonce hashes the key.
  const use = await consumeWebAuthNonce(
    createSupabaseAdminClient(),
    `sep53:${body.token}`,
    new Date(Date.now() + CHALLENGE_TTL_MS),
  );
  if (use === "unavailable") return Response.json({ error: "Sign-in is unavailable right now. Try again." }, { status: 503 });
  if (use === "used") {
    return Response.json({ error: "This login request was already used. Connect your wallet again." }, { status: 401 });
  }

  return openWalletSession(address);
}
