import { DOC_ID } from "@/lib/audit/summary";
import { EMBED_SIZE, embedUrl, parseEmbedTheme, type EmbedTheme } from "@/lib/audit/embed";

/*
 * oEmbed (https://oembed.com) for the proof card (WP-4.8, DOQ-72), so sites
 * that unfurl links through oEmbed, Notion's embeds among them, show the card
 * for a pasted audit or embed link. Pure: the route passes the request in.
 */

/** The document, the card's theme, and the origin the pasted URL is on. */
export type OembedTarget = { docId: string; theme: EmbedTheme; origin: string };

/**
 * The document a pasted URL names: one of this site's audit pages
 * (/d/<docId>) or cards (/embed/d/<docId>), on one of `hosts`. Anything else,
 * including another site's URL, is null, so the endpoint never vouches for a
 * page that is not Doqtri's.
 */
export function parseOembedTarget(raw: string | null, hosts: readonly string[]): OembedTarget | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!hosts.includes(url.host.toLowerCase())) return null;
  const match = /^\/(?:embed\/)?d\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) return null;
  let docId: string;
  try {
    docId = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (!DOC_ID.test(docId)) return null;
  return { docId, theme: parseEmbedTheme(url.searchParams.get("theme")), origin: url.origin };
}

/** A positive whole number from maxwidth / maxheight, or null. */
export function parseMax(raw: string | null): number | null {
  if (!raw || !/^\d{1,5}$/.test(raw)) return null;
  const n = Number(raw);
  return n > 0 ? n : null;
}

export type OembedResponse = {
  version: "1.0";
  type: "rich";
  provider_name: "Doqtri";
  provider_url: string;
  title: string;
  html: string;
  width: number;
  height: number;
  cache_age: number;
};

/** The card as an oEmbed "rich" answer, sized within maxwidth / maxheight. */
export function buildOembed(
  target: OembedTarget,
  title: string | null,
  max: { width: number | null; height: number | null } = { width: null, height: null },
): OembedResponse {
  const width = Math.min(EMBED_SIZE.width, max.width ?? EMBED_SIZE.width);
  const height = Math.min(EMBED_SIZE.height, max.height ?? EMBED_SIZE.height);
  const src = embedUrl(target.origin, target.docId, target.theme).replace(/&/g, "&amp;");
  return {
    version: "1.0",
    type: "rich",
    provider_name: "Doqtri",
    provider_url: target.origin,
    title: title ?? "Doqtri proof on Stellar",
    html:
      `<iframe src="${src}" width="${width}" height="${height}" style="border:0;border-radius:16px;max-width:100%" ` +
      `loading="lazy" title="Doqtri proof on Stellar"></iframe>`,
    width,
    height,
    cache_age: 300,
  };
}
