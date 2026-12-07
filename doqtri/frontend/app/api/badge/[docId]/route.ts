import { badgeCacheControl, badgeFor, renderBadge } from "@/lib/audit/badge";
import { loadAuditSummary } from "@/lib/audit/summary";

export const runtime = "nodejs";

/**
 * GET /api/badge/<docId> (or <docId>.svg): the document's "Verified on
 * Stellar" badge (WP-4.8, DOQ-72), for a README or any page to hotlink.
 *
 * It reads what the public audit page reads and nothing else, takes no
 * cookies and sets none (the proxy leaves /api alone). Every state answers
 * 200 with an SVG, as shields does, so a broken or unknown document still
 * shows a readable badge instead of a broken image. The SVG gets a CSP that
 * forbids everything, so opening it directly runs nothing.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/badge/[docId]">) {
  const { docId: raw } = await ctx.params;
  const docId = raw.replace(/\.svg$/i, "");
  const summary = await loadAuditSummary(docId);
  return new Response(renderBadge(badgeFor(summary)), {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": badgeCacheControl(summary.state),
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
  });
}
