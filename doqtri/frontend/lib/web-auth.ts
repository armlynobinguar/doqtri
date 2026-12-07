import "server-only";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { consumeRateLimit, rateLimitClientKey } from "@/lib/rate-limit";

/**
 * What SEP-10 and SEP-45 hand back once a wallet has proved control of an
 * account: a short-lived JWT, and the one-time use of every challenge and
 * token (WP-4.8, DOQ-65 and DOQ-66; server-only).
 *
 * The JWT is HS256 under a key derived from SUPABASE_SERVICE_ROLE_KEY, the
 * pattern lib/wallet-challenge.ts uses, with its own label so no other HMAC
 * in the app can be replayed as a token. No new secret to manage.
 */

/** SEP-10 lets the server pick; short, because the app only trades it for a session at once. */
export const WEB_AUTH_TOKEN_TTL_SECONDS = 15 * 60;

/** `bnd`: the hex sha256 of the app's binding cookie, when the challenge carried one. */
export type WebAuthClaims = { iss: string; sub: string; iat: number; exp: number; jti: string; bnd?: string };

function key(secret: string): Buffer {
  return createHmac("sha256", secret).update("doqtri-web-auth-jwt").digest();
}

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function signWebAuthToken(
  params: { iss: string; sub: string; bnd?: string | null },
  secret: string,
  now = Date.now(),
): { token: string; claims: WebAuthClaims } {
  const iat = Math.floor(now / 1000);
  const claims: WebAuthClaims = { iss: params.iss, sub: params.sub, iat, exp: iat + WEB_AUTH_TOKEN_TTL_SECONDS, jti: randomUUID() };
  if (params.bnd) claims.bnd = params.bnd;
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
 * Binds a token to the browser that asked for its challenge. GET
 * /api/auth/sep10 sets a random value in an httpOnly, SameSite=Strict cookie
 * and puts its hash in the challenge; the token carries the hash as `bnd`;
 * POST /api/auth/wallet/session opens a session only when the cookie still
 * matches. A SEP-10 client elsewhere gets a valid token but no session: a
 * browser on another origin never sees or sends this cookie.
 */
export const BINDING_COOKIE = "doqtri_web_auth_binding";

export const bindingHash = (value: string): Buffer => createHash("sha256").update(value, "utf8").digest();

export function newBinding(): { value: string; hash: Buffer; cookie: string } {
  const value = randomBytes(32).toString("base64url");
  // Path covers the challenge and the session exchange; lives as long as a challenge.
  const cookie = `${BINDING_COOKIE}=${value}; Path=/api/auth; Max-Age=${WEB_AUTH_TOKEN_TTL_SECONDS}; HttpOnly; Secure; SameSite=Strict`;
  return { value, hash: bindingHash(value), cookie };
}

export function readBindingCookie(headers: Headers): string | null {
  for (const part of (headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === BINDING_COOKIE) return rest.join("=") || null;
  }
  return null;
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

// ---------------------------------------------------------------------------
// What GET/POST /api/auth/sep10 and /api/auth/sep45 answer alike: both SEPs
// ask for the same CORS header, body formats and error shape.

/** Per minute, per caller address and in total. A SEP-45 token costs an RPC simulation, so it is not looser. */
export const CHALLENGE_RATE_LIMIT = { clientLimit: 20, globalLimit: 600, windowSeconds: 60 } as const;
export const TOKEN_RATE_LIMIT = { clientLimit: 10, globalLimit: 300, windowSeconds: 60 } as const;

const CORS = { "Access-Control-Allow-Origin": "*" };

export const webAuthAnswer = (body: object, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store", ...headers } });

export function webAuthPreflight(): Response {
  return new Response(null, {
    status: 204,
    headers: { ...CORS, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" },
  });
}

/** 404 while the endpoint's flag is off, 503 while it is on but its env is not set up. */
export function webAuthUnserved(sep: "SEP-10" | "SEP-45", reason: "off" | "misconfigured"): Response {
  return reason === "off"
    ? webAuthAnswer({ error: `${sep} is not enabled on this server.` }, 404)
    : webAuthAnswer({ error: `${sep} is not configured on this server.` }, 503);
}

/** Null when the request may go on, else the 429 or 503 to answer. */
export async function webAuthLimited(
  admin: SupabaseClient,
  request: Request,
  scope: string,
  limits: { clientLimit: number; globalLimit: number; windowSeconds: number },
): Promise<Response | null> {
  const limit = await consumeRateLimit(admin, { scope, client: rateLimitClientKey(request.headers), ...limits });
  if (limit.ok) return null;
  return limit.reason === "limited"
    ? webAuthAnswer({ error: "Too many requests." }, 429, { "Retry-After": String(limit.retryAfterSeconds) })
    : webAuthAnswer({ error: "Sign-in is unavailable right now. Try again." }, 503);
}

/** One string field of a JSON or form body, the two formats both SEPs allow; null when absent or unreadable. */
export async function readBodyField(request: Request, name: string): Promise<string | null> {
  const type = request.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const value = ((await request.json()) as Record<string, unknown> | null)?.[name];
      return typeof value === "string" ? value : null;
    }
    if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
      const value = (await request.formData()).get(name);
      return typeof value === "string" ? value : null;
    }
  } catch {
    return null;
  }
  return null;
}
