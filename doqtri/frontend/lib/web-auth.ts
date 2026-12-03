import "server-only";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * What SEP-10 (and, from DOQ-66, SEP-45) hands back once a wallet has proved
 * control of an account: a short-lived JWT, and the one-time use of every
 * challenge and token (WP-4.8, DOQ-65; server-only).
 *
 * The JWT is HS256 under a key derived from SUPABASE_SERVICE_ROLE_KEY, the
 * pattern lib/wallet-challenge.ts uses, with its own label so no other HMAC
 * in the app can be replayed as a token. No new secret to manage.
 */

/** SEP-10 lets the server pick; short, because the app only trades it for a session at once. */
export const WEB_AUTH_TOKEN_TTL_SECONDS = 15 * 60;

export type WebAuthClaims = { iss: string; sub: string; iat: number; exp: number; jti: string };

function key(secret: string): Buffer {
  return createHmac("sha256", secret).update("doqtri-web-auth-jwt").digest();
}

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function signWebAuthToken(
  params: { iss: string; sub: string },
  secret: string,
  now = Date.now(),
): { token: string; claims: WebAuthClaims } {
  const iat = Math.floor(now / 1000);
  const claims: WebAuthClaims = { iss: params.iss, sub: params.sub, iat, exp: iat + WEB_AUTH_TOKEN_TTL_SECONDS, jti: randomUUID() };
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`;
  const sig = createHmac("sha256", key(secret)).update(body).digest("base64url");
  return { token: `${body}.${sig}`, claims };
}

export type WebAuthTokenResult =
  | { ok: true; claims: WebAuthClaims }
  | { ok: false; reason: "malformed" | "tampered" | "expired" | "wrong-issuer" };

/** Checks the signature, the header, the issuer and the expiry. The caller still consumes `jti`. */
export function verifyWebAuthToken(
  token: string,
  params: { iss: string },
  secret: string,
  now = Date.now(),
): WebAuthTokenResult {
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "malformed" };
  const [header, payload, sig] = parts;
  const expected = Buffer.from(createHmac("sha256", key(secret)).update(`${header}.${payload}`).digest("base64url"));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "tampered" };

  let claims: WebAuthClaims;
  try {
    const head = JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as { alg?: string };
    if (head.alg !== "HS256") return { ok: false, reason: "malformed" };
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as WebAuthClaims;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (typeof claims.sub !== "string" || typeof claims.jti !== "string" || typeof claims.exp !== "number") {
    return { ok: false, reason: "malformed" };
  }
  if (claims.iss !== params.iss) return { ok: false, reason: "wrong-issuer" };
  if (!(Math.floor(now / 1000) < claims.exp)) return { ok: false, reason: "expired" };
  return { ok: true, claims };
}

/**
 * Marks `key` used until `expiresAt` (consume_web_auth_nonce(), backend
 * migration 20261203100000). True the first time, false on every later call
 * before it expires. Fails closed: "unavailable" when the database cannot
 * answer, and the caller refuses the sign-in (503), never lets it through.
 * The key is hashed here, so the table holds no challenge or token.
 */
export async function consumeWebAuthNonce(
  admin: SupabaseClient,
  key: string,
  expiresAt: Date,
): Promise<"fresh" | "used" | "unavailable"> {
  const { data, error } = await admin.rpc("consume_web_auth_nonce", {
    p_key: createHash("sha256").update(key, "utf8").digest("hex"),
    p_expires_at: expiresAt.toISOString(),
  });
  if (error || typeof data !== "boolean") {
    console.error(`[web-auth] nonce not recorded: ${error?.message ?? "no answer"}`);
    return "unavailable";
  }
  return data ? "fresh" : "used";
}
