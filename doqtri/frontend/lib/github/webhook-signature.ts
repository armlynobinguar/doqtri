import { createHmac, timingSafeEqual } from "node:crypto";

/*
 * GitHub webhook signatures (WP-4.8, DOQ-76), server-only.
 *
 * GitHub signs each delivery's raw body with HMAC-SHA256 under the hook's
 * secret and sends `X-Hub-Signature-256: sha256=<hex>`. A delivery is
 * accepted only when that matches, compared in constant time.
 *
 * Two kinds of secret, so both setups work:
 *   - a GitHub App: one secret for every delivery, GITHUB_APP_WEBHOOK_SECRET;
 *   - a repository webhook: one secret per connected repo, derived as
 *     HMAC-SHA256(GITHUB_WEBHOOK_SEED, "doqtri-github-webhook:" + connection
 *     id). Nothing secret is stored: the database holds only the connection,
 *     and an admin can be shown the secret again at any time.
 */

/** A seed or app secret shorter than this is refused as too guessable. */
export const MIN_SECRET_LENGTH = 32;

const SIGNATURE = /^sha256=([0-9a-f]{64})$/;

/**
 * Whether `signatureHeader` is GitHub's signature of `rawBody` under
 * `secret`. Constant time in the signature; false for a missing or
 * malformed header or an empty secret.
 */
export function verifySignature(rawBody: string | Uint8Array, signatureHeader: string | null, secret: string): boolean {
  if (!secret || !signatureHeader) return false;
  const match = SIGNATURE.exec(signatureHeader.trim().toLowerCase());
  if (!match) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const given = Buffer.from(match[1], "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** `sha256=<hex>` for `rawBody`, as GitHub sends it. For tests and the setup page's self-check. */
export function signBody(rawBody: string | Uint8Array, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

/** The env var's value when it is long enough to use, else null. */
function strongEnv(name: "GITHUB_WEBHOOK_SEED" | "GITHUB_APP_WEBHOOK_SECRET"): string | null {
  const value = process.env[name]?.trim();
  return value && value.length >= MIN_SECRET_LENGTH ? value : null;
}

/** The repo webhook secret of one connection, or null when GITHUB_WEBHOOK_SEED isn't set. */
export function connectionSecret(connectionId: string, seed: string | null = strongEnv("GITHUB_WEBHOOK_SEED")): string | null {
  if (!seed) return null;
  return createHmac("sha256", seed).update(`doqtri-github-webhook:${connectionId}`).digest("hex");
}

/** The GitHub App's webhook secret, or null when unset. */
export function appSecret(): string | null {
  return strongEnv("GITHUB_APP_WEBHOOK_SECRET");
}
