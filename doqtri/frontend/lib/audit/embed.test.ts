import { describe, expect, it } from "vitest";
import {
  auditUrl,
  badgeUrl,
  embedUrl,
  oembedUrl,
  parseEmbedTheme,
  progressShares,
  shareSnippets,
  shortHash,
} from "@/lib/audit/embed";

const ORIGIN = "https://www.doqtri.xyz";
const DOC = "1ddab12a-1b57-49c6-8a32-558ca51deeec";

describe("parseEmbedTheme", () => {
  it("reads light, in any case, and defaults to dark", () => {
    expect(parseEmbedTheme("light")).toBe("light");
    expect(parseEmbedTheme(" LIGHT ")).toBe("light");
    expect(parseEmbedTheme("dark")).toBe("dark");
    expect(parseEmbedTheme(undefined)).toBe("dark");
    expect(parseEmbedTheme(null)).toBe("dark");
    expect(parseEmbedTheme("solarized")).toBe("dark");
  });

  it("takes the first of a repeated parameter", () => {
    expect(parseEmbedTheme(["light", "dark"])).toBe("light");
    expect(parseEmbedTheme([])).toBe("dark");
  });
});

describe("URLs", () => {
  it("builds each page's URL, with or without a trailing slash on the origin", () => {
    expect(auditUrl(`${ORIGIN}/`, DOC)).toBe(`${ORIGIN}/d/${DOC}`);
    expect(badgeUrl(ORIGIN, DOC)).toBe(`${ORIGIN}/api/badge/${DOC}`);
    expect(embedUrl(ORIGIN, DOC)).toBe(`${ORIGIN}/embed/d/${DOC}`);
    expect(embedUrl(ORIGIN, DOC, "light")).toBe(`${ORIGIN}/embed/d/${DOC}?theme=light`);
  });

  it("encodes the page URL given to oEmbed", () => {
    expect(oembedUrl(ORIGIN, `${ORIGIN}/embed/d/${DOC}?theme=light`)).toBe(
      `${ORIGIN}/api/oembed?url=${encodeURIComponent(`${ORIGIN}/embed/d/${DOC}?theme=light`)}&format=json`,
    );
  });

  it("encodes an id rather than letting it change the path", () => {
    expect(auditUrl(ORIGIN, "a/../b")).toBe(`${ORIGIN}/d/a%2F..%2Fb`);
  });
});

describe("shareSnippets", () => {
  const snippets = shareSnippets(ORIGIN, DOC);

  it("links the README badge to the audit page", () => {
    expect(snippets.markdown).toBe(`[![Verified on Stellar](${ORIGIN}/api/badge/${DOC})](${ORIGIN}/d/${DOC})`);
  });

  it("frames the card in a sized, lazy iframe", () => {
    expect(snippets.iframe).toContain(`src="${ORIGIN}/embed/d/${DOC}"`);
    expect(snippets.iframe).toMatch(/width="480" height="220"/);
    expect(snippets.iframe).toContain('loading="lazy"');
  });

  it("puts the light-theme URL in the iframe and the plain link", () => {
    const light = shareSnippets(ORIGIN, DOC, "light");
    expect(light.iframe).toContain(`src="${ORIGIN}/embed/d/${DOC}?theme=light"`);
    expect(light.link).toBe(`${ORIGIN}/embed/d/${DOC}?theme=light`);
  });

  it("links the HTML badge to the audit page", () => {
    expect(snippets.badge).toBe(`<a href="${ORIGIN}/d/${DOC}"><img src="${ORIGIN}/api/badge/${DOC}" alt="Verified on Stellar" /></a>`);
  });
});

describe("shortHash", () => {
  it("keeps both ends of a long hash", () => {
    expect(shortHash("a".repeat(6) + "b".repeat(52) + "c".repeat(6))).toBe("aaaaaa…cccccc");
  });

  it("leaves a short value alone", () => {
    expect(shortHash("abc")).toBe("abc");
  });
});

describe("progressShares", () => {
  it("always adds up to 100", () => {
    const shares = progressShares({ total: 3, verified: 1, built: 1, building: 1, planned: 0 });
    expect(shares.verified + shares.built + shares.building + shares.planned).toBe(100);
  });

  it("is all zero with nothing recorded", () => {
    expect(progressShares({ total: 0, verified: 0, built: 0, building: 0, planned: 0 })).toEqual({
      verified: 0,
      built: 0,
      building: 0,
      planned: 0,
    });
  });

  it("is all verified when everything is", () => {
    expect(progressShares({ total: 4, verified: 4, built: 0, building: 0, planned: 0 }).verified).toBe(100);
  });
});
