import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { safeNextPath, withNext } from "@/lib/email-auth";
import { ENDED_PROMO_REWRITE, MINDMAP_PROMO, PROMO_PATH } from "@/lib/promo";
import { SHARE_GONE_HEADER, SHARE_NOT_FOUND_REWRITE, SHARE_PATH_PREFIX, shareTokenFromPath } from "@/lib/mindmap-share";

/**
 * Next 16 renamed `middleware` to `proxy`; the behavior is unchanged.
 *
 * Two jobs: refresh the Supabase auth cookies on every request so server
 * components see a live session, and do a coarse signed-in/signed-out
 * redirect. This is an optimistic check only — the real authorization is RLS
 * plus the per-route session lookups.
 */
/** Signed-out pages; signed-in users are sent on to the vault instead. */
const PUBLIC_ROUTES = new Set(["/", "/login", "/signup", "/forgot-password"]);

/**
 * Vault pages a signed-out visitor is sent to sign in for, then back to.
 * Admin pages are left out: they stay hidden from anyone but an admin.
 */
function isSignInTarget(pathname: string): boolean {
  return pathname === "/vault" || pathname.startsWith("/vault/");
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;
  const isPublicRoute = PUBLIC_ROUTES.has(pathname);
  // Public audit pages and the docs must open for anyone, signed in or not.
  const isAuditRoute = pathname.startsWith("/d/");
  const isDocsRoute = pathname === "/docs" || pathname.startsWith("/docs/");
  // So must the legal pages, which sign-up links to. Each is a 404 until the
  // gate in lib/legal.ts is on.
  const isLegalRoute = pathname === "/privacy" || pathname === "/terms";
  // So must the promo portal, which the landing links to while the promo runs;
  // it shows sign-in when needed. Once it ends it is a 404 for everyone,
  // signed in or not (the page's notFound() is the second guard).
  const isPromoRoute = pathname === PROMO_PATH;
  if (isPromoRoute && !MINDMAP_PROMO.active) {
    const url = request.nextUrl.clone();
    url.pathname = ENDED_PROMO_REWRITE;
    const rewrite = NextResponse.rewrite(url, { request });
    // Keep any refreshed auth cookies.
    for (const cookie of response.cookies.getAll()) rewrite.cookies.set(cookie);
    return rewrite;
  }
  // A shared mindmap link (WP-4.7, DOQ-53) opens for anyone with it, signed
  // in or not. A malformed, unknown or revoked token is rewritten to a path no
  // route matches, so it gets a real 404 status before the root loading.tsx
  // streams a 200 (as for the promo above); a failed check counts as unknown.
  // Never indexed, whatever the answer.
  if (pathname.startsWith(SHARE_PATH_PREFIX)) {
    const token = shareTokenFromPath(pathname);
    let live = false;
    if (token) {
      const { data, error } = await supabase.rpc("mindmap_share_live", { p_token: token });
      live = !error && data === true;
    }
    let shared = response;
    if (!live) {
      const url = request.nextUrl.clone();
      url.pathname = SHARE_NOT_FOUND_REWRITE;
      const headers = new Headers(request.headers);
      headers.set(SHARE_GONE_HEADER, "1");
      shared = NextResponse.rewrite(url, { request: { headers } });
      for (const cookie of response.cookies.getAll()) shared.cookies.set(cookie);
    }
    shared.headers.set("X-Robots-Tag", "noindex, nofollow");
    return shared;
  }
  // The read-only demo vault is for visitors, and signed-in users may open it too.
  const isDemoRoute = pathname === "/demo" || pathname.startsWith("/demo/");
  // Emailed links land on /auth/confirm signed out and leave signed in.
  const isAuthCallback = pathname.startsWith("/auth/");
  // Shared referral links remember the code, then send the visitor to sign up.
  const isReferralLink = pathname.startsWith("/r/");
  // Opened signed out (an expired or used reset link), the page says so and
  // links to a new one rather than dropping the visitor on the landing (DOQ-75).
  const isPasswordReset = pathname === "/reset-password";
  if (
    isAuditRoute ||
    isDocsRoute ||
    isLegalRoute ||
    isPromoRoute ||
    isDemoRoute ||
    isAuthCallback ||
    isReferralLink ||
    isPasswordReset
  ) {
    return response;
  }

  // Unauthenticated users may view the landing and the sign-in screens.
  // A vault page (a shared note link, say) goes to sign-in with `?next=`, so
  // the visitor lands back on it afterwards. Everything else goes to the
  // landing.
  if (!user && !isPublicRoute) {
    if (isSignInTarget(pathname)) {
      const next = safeNextPath(pathname + request.nextUrl.search);
      return NextResponse.redirect(new URL(withNext("/login", next), request.url));
    }
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  // Signed-in users skip marketing and sign-in screens and land in the vault,
  // or on the page that sent them to sign in (`?next=`, e.g. /vault/mindmap).
  if (user && isPublicRoute) {
    const next = safeNextPath(request.nextUrl.searchParams.get("next"));
    const target = PUBLIC_ROUTES.has(new URL(next, request.url).pathname) ? "/vault" : next;
    return NextResponse.redirect(new URL(target, request.url));
  }

  return response;
}

export const config = {
  // Everything except static assets, the generated link-preview image and
  // robots.txt / sitemap.xml (crawlers fetch them signed out), and the API
  // routes, which verify the session themselves and must be able to return 401
  // rather than a redirect. The public mindmap link status endpoint
  // (POST /api/mindmap-links/status, WP-4.7, DOQ-54) is one of those: it takes
  // no session, so the proxy must never redirect it, and proxy.test.ts pins
  // that the matcher leaves it alone. An expired link is a 404 at /m/<token>
  // through mindmap_share_live() above, like a revoked one. /.well-known/
  // (the SEP-1 stellar.toml, WP-4.8, DOQ-60) is for wallets and crawlers that
  // never sign in, so the proxy leaves it alone too. So is the embeddable
  // proof card at /embed/ (WP-4.8, DOQ-72): it sits in other sites' iframes,
  // where a session refresh would only mean third-party cookies, and it is
  // public, so it must never redirect.
  matcher: [
    "/((?!_next/static|_next/image|api/|\\.well-known/|embed/|favicon.ico|opengraph-image|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
