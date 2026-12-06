/*
 * URLs and copy-paste snippets for sharing a document's proof (WP-4.8,
 * DOQ-72): the badge, the embeddable card at /embed/d/<docId>, and the
 * audit page. Pure, so the Share / Embed panel, the embed page and oEmbed
 * agree on every URL.
 */

export type EmbedTheme = "light" | "dark";

/** `?theme=light` or `?theme=dark`; anything else, or nothing, is dark (the app's default). */
export function parseEmbedTheme(value: string | string[] | undefined | null): EmbedTheme {
  const first = Array.isArray(value) ? value[0] : value;
  return first?.trim().toLowerCase() === "light" ? "light" : "dark";
}

function base(origin: string): string {
  return origin.replace(/\/+$/, "");
}

export function auditUrl(origin: string, docId: string): string {
  return `${base(origin)}/d/${encodeURIComponent(docId)}`;
}

export function badgeUrl(origin: string, docId: string): string {
  return `${base(origin)}/api/badge/${encodeURIComponent(docId)}`;
}

/** The card; dark is the default, so only light is spelled out. */
export function embedUrl(origin: string, docId: string, theme: EmbedTheme = "dark"): string {
  const url = `${base(origin)}/embed/d/${encodeURIComponent(docId)}`;
  return theme === "light" ? `${url}?theme=light` : url;
}

/** The oEmbed endpoint's answer for one of this site's pages. */
export function oembedUrl(origin: string, pageUrl: string, format: "json" = "json"): string {
  return `${base(origin)}/api/oembed?url=${encodeURIComponent(pageUrl)}&format=${format}`;
}

/** The card's size in an iframe: wide enough for a hash, short enough for a README. */
export const EMBED_SIZE = { width: 480, height: 220 } as const;

function attr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export type Snippets = {
  /** README: the badge, linking to the audit page. */
  markdown: string;
  /** HTML: the card in an iframe. */
  iframe: string;
  /** HTML: the badge, linking to the audit page. */
  badge: string;
  /** A plain URL for Notion's /embed and other "paste a link" embeds. */
  link: string;
};

export function shareSnippets(origin: string, docId: string, theme: EmbedTheme = "dark"): Snippets {
  const audit = auditUrl(origin, docId);
  const badge = badgeUrl(origin, docId);
  const card = embedUrl(origin, docId, theme);
  return {
    markdown: `[![Verified on Stellar](${badge})](${audit})`,
    iframe:
      `<iframe src="${attr(card)}" width="${EMBED_SIZE.width}" height="${EMBED_SIZE.height}" ` +
      `style="border:0;border-radius:16px;max-width:100%" loading="lazy" title="Doqtri proof on Stellar"></iframe>`,
    badge: `<a href="${attr(audit)}"><img src="${attr(badge)}" alt="Verified on Stellar" /></a>`,
    link: card,
  };
}

/** `abcd1234…wxyz7890`: enough of a hash to recognise, short enough for a card. */
export function shortHash(hash: string, size = 6): string {
  return hash.length <= size * 2 + 1 ? hash : `${hash.slice(0, size)}…${hash.slice(-size)}`;
}

/** Share of recorded nodes in each stage, as whole percents that add up to 100. */
export function progressShares(nodes: { total: number; verified: number; built: number; building: number; planned: number }) {
  if (nodes.total === 0) return { verified: 0, built: 0, building: 0, planned: 0 };
  const pct = (n: number) => Math.round((n / nodes.total) * 100);
  const verified = pct(nodes.verified);
  const built = pct(nodes.built);
  const building = pct(nodes.building);
  // Rounding leftovers go to planned, so the bar always fills exactly.
  return { verified, built, building, planned: Math.max(0, 100 - verified - built - building) };
}
