/*
 * The diff page's shareable URL (WP-4.8, DOQ-73): /d/<docId>/diff?from=v2&to=v5.
 * Pure, so the page, the version pickers and the links to it agree.
 */

/** "v2", "V2" or "2" -> 2; anything else (or a repeated parameter's later values) -> null. */
export function parseVersionParam(raw: string | string[] | undefined | null): number | null {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  if (!value) return null;
  const match = /^v?(\d{1,7})$/i.exec(value);
  if (!match) return null;
  const n = Number(match[1]);
  return n >= 1 ? n : null;
}

export type DiffRange =
  | { ok: true; from: number; to: number; notice: string | null }
  | { ok: false; reason: "too-few-versions" };

/**
 * The two versions to compare, from the query and the versions that exist
 * (any order). Missing or unknown versions fall back to the default,
 * previous vs latest, with a notice saying so; reversed ones are swapped.
 */
export function resolveRange(
  query: { from?: string | string[] | null; to?: string | string[] | null },
  available: readonly number[],
): DiffRange {
  const versions = [...new Set(available)].sort((a, b) => a - b);
  if (versions.length < 2) return { ok: false, reason: "too-few-versions" };
  const latest = versions[versions.length - 1];
  const previous = versions[versions.length - 2];

  const rawFrom = Array.isArray(query.from) ? query.from[0] : query.from;
  const rawTo = Array.isArray(query.to) ? query.to[0] : query.to;
  let from = parseVersionParam(rawFrom);
  let to = parseVersionParam(rawTo);
  const notices: string[] = [];

  if (rawFrom && (from === null || !versions.includes(from))) {
    notices.push(`“${rawFrom}” is not an anchored version`);
    from = null;
  }
  if (rawTo && (to === null || !versions.includes(to))) {
    notices.push(`“${rawTo}” is not an anchored version`);
    to = null;
  }
  if (from === null && to === null) {
    from = previous;
    to = latest;
  } else if (from === null) {
    // Only "to": compare it with the version before it (or the first with the second).
    const at = versions.indexOf(to!);
    [from, to] = at === 0 ? [versions[0], versions[1]] : [versions[at - 1], to!];
  } else if (to === null) {
    // Only "from": compare it with the latest (or the one after, if it is the latest).
    const at = versions.indexOf(from);
    [from, to] = at === versions.length - 1 ? [versions[at - 1], from] : [from, latest];
  }
  if (from > to!) {
    [from, to] = [to, from];
    notices.push("the older version is shown first");
  }
  const notice = notices.length ? `${capitalise(notices.join("; "))}.` : null;
  return { ok: true, from, to: to!, notice };
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The diff page for two versions, or previous vs latest with neither. */
export function diffHref(docId: string, from?: number, to?: number): string {
  const base = `/d/${encodeURIComponent(docId)}/diff`;
  if (from === undefined || to === undefined) return base;
  return `${base}?from=v${from}&to=v${to}`;
}
