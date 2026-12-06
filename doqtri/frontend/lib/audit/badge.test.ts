import { describe, expect, it } from "vitest";
import { BADGE_COLORS, cleanText, escapeXml, renderBadge, textWidth } from "@/lib/audit/badge";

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
