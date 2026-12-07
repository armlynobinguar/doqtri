"use client";

import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { signSorobanTx, signWalletMessage } from "@/lib/wallet";

type Tokens = { error?: string; access_token?: string; refresh_token?: string };

/**
 * Exchanges a connected wallet for a Supabase session and installs it in the
 * browser client. Shared by the landing page's connect button and the
 * in-vault reconnect, so both take the same path.
 *
 * SEP-10 (WP-4.8, DOQ-65) when the server serves it: the wallet signs the
 * challenge transaction (signTransaction; never submitted), the endpoint
 * answers a token, and the token buys the session. While the endpoint answers
 * 404 (STELLAR_WEB_AUTH_SEP10 off) or 503 (on but the signing key pair is not
 * set up), the SEP-53 message signature below is used instead, for one release.
 */
export async function exchangeWalletSession(address: string): Promise<void> {
  await installSession((await sep10Session(address)) ?? (await sep53Session(address)));
}

/** Installs the session a sign-in route answered; throws the route's error otherwise. */
export async function installSession(res: Response): Promise<void> {
  const payload = (await res.json().catch(() => ({}))) as Tokens;
  if (!res.ok || !payload.access_token || !payload.refresh_token) {
    throw new Error(payload.error ?? "Wallet login failed");
  }

  const { error } = await createSupabaseBrowserClient().auth.setSession({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
  });
  if (error) throw error;
}

/** The session response through SEP-10, or null when the server does not serve it. */
async function sep10Session(address: string): Promise<Response | null> {
  // Same-origin credentials: the GET sets the binding cookie the session exchange checks.
  const challengeRes = await fetch(`/api/auth/sep10?account=${encodeURIComponent(address)}`, {
    cache: "no-store",
    credentials: "same-origin",
  });
  if (challengeRes.status === 404 || challengeRes.status === 503) return null;
  const challenge = (await challengeRes.json().catch(() => ({}))) as { error?: string; transaction?: string };
  if (!challengeRes.ok || !challenge.transaction) {
    throw new Error(challenge.error ?? "Could not start wallet login");
  }

  // Plain signTransaction on the configured network; nothing Soroban-specific.
  const signed = await signSorobanTx(challenge.transaction, address);

  const tokenRes = await fetch("/api/auth/sep10", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transaction: signed }),
  });
  const token = (await tokenRes.json().catch(() => ({}))) as { error?: string; token?: string };
  if (!tokenRes.ok || !token.token) throw new Error(token.error ?? "Wallet signature could not be verified.");

  return fetch("/api/auth/wallet/session", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: token.token }),
  });
}

/** The SEP-53 path: a signed message instead of a transaction. */
async function sep53Session(address: string): Promise<Response> {
  const challengeRes = await fetch("/api/auth/wallet/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address }),
  });
  const challenge = (await challengeRes.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    token?: string;
  };
  if (!challengeRes.ok || !challenge.message || !challenge.token) {
    throw new Error(challenge.error ?? "Could not start wallet login");
  }

  const signature = await signWalletMessage(challenge.message, address);

  return fetch("/api/auth/wallet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address, token: challenge.token, signature }),
  });
}
