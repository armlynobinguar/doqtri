/*
 * The "Verified on Stellar" badge (WP-4.8, DOQ-72): a shields.io-style flat
 * SVG that a README hotlinks from /api/badge/<docId>. Pure: the route reads
 * the document's summary and hands it here.
 *
 * The SVG is built as a string, so every piece of text in it is escaped, and
 * it carries no script, no external reference and no font file: GitHub's
 * image proxy serves it as an image, and a browser opening it directly runs
 * nothing.
 */

export type Badge = {
  label: string;
  message: string;
  /** Message background, a #rrggbb colour. */
  color: string;
};

/** Shields' palette, so the badge sits well next to others in a README. */
export const BADGE_COLORS = {
  verified: "#1fa971",
  anchored: "#7d00ff",
  unknown: "#9f9f9f",
  error: "#e05d44",
} as const;

const LABEL_BG = "#555";
const MAX_TEXT = 64;

/** Escapes text for SVG character data and attribute values. */
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Drops control characters (invalid in XML 1.0) and caps the length. */
export function cleanText(text: string): string {
  // eslint-disable-next-line no-control-regex
  const stripped = text.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return stripped.length > MAX_TEXT ? `${stripped.slice(0, MAX_TEXT - 1)}…` : stripped;
}

/**
 * Approximate width of text in 11px Verdana, the font shields uses. There is
 * no font metrics at hand on the server, so characters are grouped by shape;
 * the estimate errs wide so text never touches the edge.
 */
export function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    if ("iljI.,:;|!'`".includes(ch)) width += 3.6;
    else if (ch === " ") width += 3.9;
    else if ("mwMW@%".includes(ch)) width += 10.2;
    else if (ch === "·") width += 4.4;
    else if (/[A-Z]/.test(ch)) width += 7.6;
    else if (/[0-9]/.test(ch)) width += 7;
    else width += 6.6;
  }
  return Math.ceil(width);
}

const PAD = 6;

/** Renders a flat badge. Always valid SVG, whatever the text. */
export function renderBadge(badge: Badge): string {
  const label = cleanText(badge.label);
  const message = cleanText(badge.message);
  const color = /^#[0-9a-f]{6}$/i.test(badge.color) ? badge.color : BADGE_COLORS.unknown;
  const labelWidth = textWidth(label) + PAD * 2;
  const messageWidth = textWidth(message) + PAD * 2;
  const width = labelWidth + messageWidth;
  const title = escapeXml(`${label}: ${message}`);
  const l = escapeXml(label);
  const m = escapeXml(message);
  // Text is drawn at 10x and scaled down, as shields does, for crisper kerning.
  const labelX = (labelWidth / 2) * 10;
  const messageX = (labelWidth + messageWidth / 2) * 10;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${title}">`,
    `<title>${title}</title>`,
    `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>`,
    `<clipPath id="r"><rect width="${width}" height="20" rx="3" fill="#fff"/></clipPath>`,
    `<g clip-path="url(#r)">`,
    `<rect width="${labelWidth}" height="20" fill="${LABEL_BG}"/>`,
    `<rect x="${labelWidth}" width="${messageWidth}" height="20" fill="${color}"/>`,
    `<rect width="${width}" height="20" fill="url(#s)"/>`,
    `</g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">`,
    `<text aria-hidden="true" x="${labelX}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)">${l}</text>`,
    `<text x="${labelX}" y="140" transform="scale(.1)">${l}</text>`,
    `<text aria-hidden="true" x="${messageX}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)">${m}</text>`,
    `<text x="${messageX}" y="140" transform="scale(.1)">${m}</text>`,
    `</g>`,
    `</svg>`,
  ].join("");
}
