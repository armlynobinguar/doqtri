import { isReservedEmail } from "@/lib/wallet-address";

/** Matches the minimum set in Supabase Auth (Dashboard -> Auth -> Providers -> Email). */
export const MIN_PASSWORD_LENGTH = 8;

/** Client-side checks; Supabase repeats its own on the server. */
export function signUpProblem(email: string, password: string): string | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Enter a valid email address.";
  if (isReservedEmail(email)) return "That email domain is reserved. Use your own email address.";
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
  }
  return null;
}

/**
 * Where an emailed link lands: /auth/confirm finishes the sign-in, then sends
 * the user to `next`. The origin must be in Supabase's redirect URL allowlist.
 */
export function confirmUrl(origin: string, next: string): string {
  return `${origin}/auth/confirm?next=${encodeURIComponent(next)}`;
}

/**
 * Only same-site paths: an emailed link's or auth screen's `next` must not
 * become an open redirect to another origin (`//evil.com`, `/\evil.com`,
 * `https://…`, or `/<tab>/evil.com`, which browsers read as `//evil.com`).
 * Resolving against a dummy origin catches every spelling the URL parser does.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/vault"): string {
  if (!next || !next.startsWith("/")) return fallback;
  try {
    const url = new URL(next, "http://same.site");
    if (url.origin !== "http://same.site") return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

/** An auth screen's path, carrying `next` along unless it is the default. */
export function withNext(path: string, next: string): string {
  return next === "/vault" ? path : `${path}?next=${encodeURIComponent(next)}`;
}

/**
 * The sign-in card's line of context. A visitor sent from a vault page
 * (DOQ-69) is told sign-in takes them back there.
 */
export function signInDescription(next: string): string {
  return next === "/vault" || !next.startsWith("/vault/")
    ? "Sign in to open your notes, graph, and mindmap."
    : "Sign in to open the page you were sent to. You'll go straight back to it.";
}

/** Shown for any auth error without a sentence of its own below. */
export const UNKNOWN_AUTH_ERROR = "Something went wrong. Try again.";

const AUTH_ERROR_SENTENCES: Record<string, string> = {
  invalid_credentials: "That email and password don't match. Try again, or reset your password.",
  email_not_confirmed: "Confirm your email before you sign in. The link is in your inbox.",
  user_already_exists: "An account with that email already exists. Sign in instead.",
  email_exists: "An account with that email already exists. Sign in instead.",
  email_address_invalid: "Enter a valid email address.",
  same_password: "Choose a new password, not the one you use now.",
  over_email_send_rate_limit: "Too many emails sent. Wait a few minutes, then try again.",
  over_request_rate_limit: "Too many tries. Wait a few minutes, then try again.",
  captcha_failed: "The security check failed. Wait for it to finish, then try again.",
  signup_disabled: "New accounts are closed right now.",
  session_not_found: "This reset link expired or was already used. Request a new one.",
  session_expired: "This reset link expired or was already used. Request a new one.",
  refresh_token_not_found: "This reset link expired or was already used. Request a new one.",
  AuthSessionMissingError: "This reset link expired or was already used. Request a new one.",
  AuthRetryableFetchError: "We couldn't reach the server. Check your connection and try again.",
};

/**
 * A plain sentence for a Supabase Auth error, so raw messages such as
 * "Auth session missing!" never reach an auth screen (DOQ-75).
 */
export function authErrorMessage(error: unknown): string {
  const { code, name, reasons } = (error ?? {}) as { code?: unknown; name?: unknown; reasons?: unknown };
  if (code === "weak_password") {
    const why = Array.isArray(reasons) ? reasons : [];
    if (why.includes("pwned")) return "That password showed up in a data breach. Choose a different one.";
    if (why.includes("characters")) return "Use a mix of letters, numbers and symbols in your password.";
    return "Choose a longer password.";
  }
  for (const key of [code, name]) {
    if (typeof key === "string" && Object.hasOwn(AUTH_ERROR_SENTENCES, key)) return AUTH_ERROR_SENTENCES[key];
  }
  // The screen gets the plain fallback; keep the original for debugging.
  console.warn("Unmapped auth error", error);
  return UNKNOWN_AUTH_ERROR;
}
