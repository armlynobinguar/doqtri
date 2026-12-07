"use client";

import { rpc } from "@stellar/stellar-sdk";
import { connectPasskeyForSignIn, signPasskeySignInEntry } from "@/lib/passkey-wallet";
import { NETWORK_PASSPHRASE, RPC_URL } from "@/lib/stellar/config";
import { decodeEntries, encodeEntries, readChallengeEntries, webAuthVerifyTx, writesOnlyNonces } from "@/lib/stellar/sep45-entries";
import { installSession } from "@/lib/wallet-session";

/** How long the passkey's signature is valid: about a minute of ledgers, enough for the prompt and the two simulations. */
const SIGNATURE_LEDGERS = 12;

/** What stellar.toml publishes for SEP-45, handed down by the server that rendered the page. */
export type PasskeySignInConfig = { contractId: string; signingKey: string };

/**
 * Signs in with a passkey wallet through SEP-45 (WP-4.8, DOQ-66), the
 * client's half of lib/stellar/sep45.ts:
 * 1. the passkey opens its wallet (C…) and the server answers a challenge;
 * 2. the challenge is checked against this site's own values before the
 *    passkey sees it: the contract, the function, the arguments, no nested
 *    calls, and the server's signature;
 * 3. the passkey signs its entry, and a simulation shows the call would
 *    write nothing but the two authorization nonces;
 * 4. the server answers a token, and the token buys the wallet owner's session.
 * Nothing is submitted to the network.
 */
export async function passkeySignIn(config: PasskeySignInConfig): Promise<void> {
  const account = await connectPasskeyForSignIn();

  // Same-origin credentials: the GET sets the binding cookie the session exchange checks.
  const challengeRes = await fetch(`/api/auth/sep45?account=${encodeURIComponent(account)}`, {
    cache: "no-store",
    credentials: "same-origin",
  });
  const challenge = (await challengeRes.json().catch(() => ({}))) as {
    error?: string;
    authorization_entries?: string;
    network_passphrase?: string;
  };
  if (!challengeRes.ok || !challenge.authorization_entries) {
    throw new Error(challenge.error ?? "Could not start passkey sign-in");
  }

  const expected = {
    contractId: config.contractId,
    homeDomain: window.location.host,
    webAuthDomain: window.location.host,
    serverAccount: config.signingKey,
    networkPassphrase: NETWORK_PASSPHRASE,
    account,
  };
  const read = readChallengeEntries(decodeEntries(challenge.authorization_entries), expected);
  if (!read.ok || challenge.network_passphrase !== NETWORK_PASSPHRASE) {
    throw new Error("The sign-in challenge is not valid for this site. Nothing was signed.");
  }

  const server = new rpc.Server(RPC_URL);
  // An RPC error is never shown raw: it can carry the RPC's URL.
  const unreachable = () => new Error("The network could not check your passkey's signature. Try again.");
  // SEP-45: the passkey's signature lasts only as long as the sign-in needs, about a minute.
  const latest = await server.getLatestLedger().catch(() => {
    throw unreachable();
  });
  const entries = [read.serverEntry, await signPasskeySignInEntry(read.clientEntry, latest.sequence + SIGNATURE_LEDGERS)];
  const simulation = await server
    .simulateTransaction(webAuthVerifyTx(expected, read.args, entries), undefined, "enforce")
    .catch(() => {
      throw unreachable();
    });
  if (
    !rpc.Api.isSimulationSuccess(simulation) ||
    !simulation.result?.retval ||
    !writesOnlyNonces(simulation.transactionData.build(), expected)
  ) {
    throw new Error("Your passkey's signature could not be checked. Nothing was sent.");
  }

  const tokenRes = await fetch("/api/auth/sep45", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ authorization_entries: encodeEntries(entries) }),
  });
  const token = (await tokenRes.json().catch(() => ({}))) as { error?: string; token?: string };
  if (!tokenRes.ok || !token.token) throw new Error(token.error ?? "Your passkey's signature could not be verified.");

  await installSession(
    await fetch("/api/auth/wallet/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: token.token }),
    }),
  );
}
