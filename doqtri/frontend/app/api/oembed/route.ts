import { buildOembed, parseMax, parseOembedTarget } from "@/lib/audit/oembed";
import { loadAuditSummary } from "@/lib/audit/summary";
import { SITE_URL } from "@/lib/site-url";

export const runtime = "nodejs";

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
};

/**
 * GET /api/oembed?url=<audit or embed URL>&format=json (WP-4.8, DOQ-72):
 * the embeddable card as an oEmbed "rich" answer. Only this site's own
 * /d/<docId> and /embed/d/<docId> URLs are answered (the production host and
 * the host this request came to, so a preview deployment answers for
 * itself); anything else is a 404, as the spec asks. JSON only: XML is 501.
 * The title is the note's only when its headings are public.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const format = url.searchParams.get("format") ?? "json";
  if (format !== "json") {
    return Response.json({ error: "Only format=json is supported." }, { status: 501, headers: HEADERS });
  }
  const hosts = [new URL(SITE_URL).host.toLowerCase(), url.host.toLowerCase()];
  const target = parseOembedTarget(url.searchParams.get("url"), hosts);
  if (!target) {
    return Response.json({ error: "Not a Doqtri audit or embed URL." }, { status: 404, headers: HEADERS });
  }
  const summary = await loadAuditSummary(target.docId);
  const body = buildOembed(target, summary.state === "anchored" ? summary.title : null, {
    width: parseMax(url.searchParams.get("maxwidth")),
    height: parseMax(url.searchParams.get("maxheight")),
  });
  return Response.json(body, {
    headers: { ...HEADERS, "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=3600" },
  });
}
