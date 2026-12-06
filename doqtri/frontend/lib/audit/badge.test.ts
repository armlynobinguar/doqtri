import { describe, expect, it } from "vitest";
import { BADGE_COLORS, badgeCacheControl, badgeFor, cleanText, escapeXml, renderBadge, textWidth } from "@/lib/audit/badge";
import type { AnchoredSummary } from "@/lib/audit/summary";

function anchored(nodes: AnchoredSummary["nodes"], network: AnchoredSummary["network"] = "testnet"): AnchoredSummary {
  return {
    state: "anchored",
    docId: "doc-1",
    network,
    version: 5,
    contentHash: "ab".repeat(32),
    updatedAt: 1_792_843_200,
    txHash: null,
    title: null,
    nodes,
    signedOffBy: null,
    autoVerified: 0,
  };
}

const counts = (verified: number, total: number) => ({ total, verified, built: total - verified, building: 0, planned: 0 });

describe("badgeFor", () => {
  it("says Verified on Stellar, green, when every recorded node is Verified", () => {
    expect(badgeFor(anchored(counts(4, 4)))).toEqual({
      label: "Verified on Stellar",
      message: "v5 · 4/4 verified · testnet",
      color: BADGE_COLORS.verified,
    });
  });

  it("says Anchored on Stellar, purple, while some nodes are not Verified", () => {
    expect(badgeFor(anchored(counts(3, 8)))).toEqual({
      label: "Anchored on Stellar",
      message: "v5 · 3/8 verified · testnet",
      color: BADGE_COLORS.anchored,
    });
  });

  it("is only anchored with no node statuses, or when history could not be read", () => {
    expect(badgeFor(anchored(counts(0, 0)))).toMatchObject({ label: "Anchored on Stellar", message: "v5 · testnet" });
    expect(badgeFor(anchored(null))).toMatchObject({ label: "Anchored on Stellar", message: "v5 · testnet" });
  });

  it("says how many reviewers signed off on this version, when any did (DOQ-75)", () => {
    expect(badgeFor({ ...anchored(counts(1, 2)), signedOffBy: 2 }).message).toBe("v5 · 1/2 verified · signed off by 2 · testnet");
    expect(badgeFor({ ...anchored(counts(1, 2)), signedOffBy: 0 }).message).toBe("v5 · 1/2 verified · testnet");
    expect(badgeFor({ ...anchored(counts(1, 2)), signedOffBy: null }).message).toBe("v5 · 1/2 verified · testnet");
  });

  it("says how many statuses the GitHub bot signed (DOQ-76)", () => {
    expect(badgeFor({ ...anchored(counts(2, 2)), autoVerified: 1 }).message).toBe("v5 · 2/2 verified · 1 auto-verified by GitHub · testnet");
    expect(badgeFor({ ...anchored(counts(2, 2)), autoVerified: 0 }).message).toBe("v5 · 2/2 verified · testnet");
  });

  it("leaves the network out on mainnet", () => {
    expect(badgeFor(anchored(counts(1, 2), "mainnet")).message).toBe("v5 · 1/2 verified");
  });

  it("is grey for a document the ledger does not hold or an id it cannot", () => {
    expect(badgeFor({ state: "not-anchored", docId: "x" })).toEqual({ label: "Doqtri", message: "not anchored", color: BADGE_COLORS.unknown });
    expect(badgeFor({ state: "invalid", docId: "x" })).toEqual({ label: "Doqtri", message: "unknown document", color: BADGE_COLORS.unknown });
  });

  it("says the ledger was unreachable rather than not anchored", () => {
    expect(badgeFor({ state: "unreachable", docId: "x" })).toEqual({ label: "Doqtri", message: "ledger unreachable", color: BADGE_COLORS.error });
  });
});

describe("badgeCacheControl", () => {
  it("is short at the CDN, stale-while-revalidate, and never cached by the browser", () => {
    for (const state of ["anchored", "not-anchored", "invalid", "unreachable"] as const) {
      const value = badgeCacheControl(state);
      expect(value).toMatch(/^public, max-age=0, s-maxage=\d+, stale-while-revalidate=\d+$/);
      expect(Number(/s-maxage=(\d+)/.exec(value)?.[1])).toBeLessThanOrEqual(120);
    }
  });

  it("keeps an unreachable ledger for the shortest time", () => {
    const sMaxAge = (s: Parameters<typeof badgeCacheControl>[0]) => Number(/s-maxage=(\d+)/.exec(badgeCacheControl(s))?.[1]);
    expect(sMaxAge("unreachable")).toBeLessThan(sMaxAge("not-anchored"));
    expect(sMaxAge("not-anchored")).toBeLessThan(sMaxAge("anchored"));
  });
});

describe("escapeXml", () => {
  it("escapes every character that could end text or an attribute", () => {
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;");
  });
});

describe("cleanText", () => {
  it("drops control characters, which XML 1.0 forbids", () => {
    expect(cleanText("v2\u0000\u001b · ok\n")).toBe("v2 · ok");
  });

  it("caps long text with an ellipsis", () => {
    const capped = cleanText("x".repeat(200));
    expect(capped).toHaveLength(64);
    expect(capped.endsWith("…")).toBe(true);
  });
});

describe("textWidth", () => {
  it("grows with the text and treats narrow letters as narrow", () => {
    expect(textWidth("")).toBe(0);
    expect(textWidth("iiii")).toBeLessThan(textWidth("mmmm"));
    expect(textWidth("Verified on Stellar")).toBeGreaterThan(textWidth("Doqtri"));
  });
});

describe("renderBadge", () => {
  const svg = renderBadge({ label: "Verified on Stellar", message: "v5 · 3/8 verified", color: BADGE_COLORS.verified });

  it("is one SVG element with an accessible name", () => {
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="Verified on Stellar: v5 · 3/8 verified"');
    expect(svg).toContain("<title>Verified on Stellar: v5 · 3/8 verified</title>");
  });

  it("is as wide as its two halves", () => {
    const width = Number(/^<svg[^>]* width="(\d+)"/.exec(svg)?.[1]);
    const halves = [...svg.matchAll(/<rect (?:x="\d+" )?width="(\d+)" height="20" fill="#/g)].map((m) => Number(m[1]));
    expect(halves).toHaveLength(2);
    expect(halves[0] + halves[1]).toBe(width);
  });

  it("fills the message with the badge's colour", () => {
    expect(svg).toContain(`fill="${BADGE_COLORS.verified}"`);
  });

  it("escapes text, so a hostile label cannot inject markup", () => {
    const hostile = renderBadge({ label: `</text><script>alert(1)</script>`, message: `" onload="x`, color: "#123456" });
    expect(hostile).not.toContain("<script");
    expect(hostile).not.toContain('" onload="');
    expect(hostile).toContain("&lt;/text&gt;&lt;script&gt;");
  });

  it("falls back to grey for anything but a #rrggbb colour", () => {
    const bad = renderBadge({ label: "a", message: "b", color: `red" onclick="x` });
    expect(bad).toContain(`fill="${BADGE_COLORS.unknown}"`);
    expect(bad).not.toContain("onclick");
  });

  it("has no script, link or external reference", () => {
    expect(svg).not.toMatch(/<script|href=|<image|<foreignObject|@import/i);
  });
});
