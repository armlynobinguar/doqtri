import { describe, expect, it } from "vitest";
import { buildOembed, parseMax, parseOembedTarget } from "@/lib/audit/oembed";

const HOSTS = ["www.doqtri.xyz", "localhost:3000"];
const DOC = "1ddab12a-1b57-49c6-8a32-558ca51deeec";

describe("parseOembedTarget", () => {
  it("reads an audit page or card URL on this site", () => {
    expect(parseOembedTarget(`https://www.doqtri.xyz/d/${DOC}`, HOSTS)).toEqual({
      docId: DOC,
      theme: "dark",
      origin: "https://www.doqtri.xyz",
    });
    expect(parseOembedTarget(`https://www.doqtri.xyz/embed/d/${DOC}?theme=light`, HOSTS)).toEqual({
      docId: DOC,
      theme: "light",
      origin: "https://www.doqtri.xyz",
    });
    expect(parseOembedTarget(`http://localhost:3000/d/${DOC}/`, HOSTS)?.docId).toBe(DOC);
  });

  it("refuses another site's URL, even with the same path", () => {
    expect(parseOembedTarget(`https://evil.example/d/${DOC}`, HOSTS)).toBeNull();
    expect(parseOembedTarget(`https://www.doqtri.xyz.evil.example/d/${DOC}`, HOSTS)).toBeNull();
  });

  it("refuses other paths, schemes and malformed input", () => {
    for (const bad of [
      null,
      "",
      "not a url",
      `https://www.doqtri.xyz/vault/${DOC}`,
      `https://www.doqtri.xyz/d/${DOC}/diff`,
      `https://www.doqtri.xyz/d/`,
      `javascript://www.doqtri.xyz/d/${DOC}`,
      `https://www.doqtri.xyz/d/%E0%A4%A`,
      `https://www.doqtri.xyz/d/a%3Cb`,
    ]) {
      expect(parseOembedTarget(bad, HOSTS)).toBeNull();
    }
  });
});

describe("parseMax", () => {
  it("takes positive whole numbers only", () => {
    expect(parseMax("320")).toBe(320);
    expect(parseMax("0")).toBeNull();
    expect(parseMax("-5")).toBeNull();
    expect(parseMax("1e3")).toBeNull();
    expect(parseMax(null)).toBeNull();
  });
});

describe("buildOembed", () => {
  const target = { docId: DOC, theme: "dark" as const, origin: "https://www.doqtri.xyz" };

  it("answers a rich embed of the card", () => {
    const body = buildOembed(target, null);
    expect(body).toMatchObject({ version: "1.0", type: "rich", provider_name: "Doqtri", width: 480, height: 220 });
    expect(body.title).toBe("Doqtri proof on Stellar");
    expect(body.html).toContain(`src="https://www.doqtri.xyz/embed/d/${DOC}"`);
  });

  it("uses a public title when there is one", () => {
    expect(buildOembed(target, "Q4 roadmap").title).toBe("Q4 roadmap");
  });

  it("fits within maxwidth and maxheight, and never grows past the card", () => {
    expect(buildOembed(target, null, { width: 300, height: 150 })).toMatchObject({ width: 300, height: 150 });
    expect(buildOembed(target, null, { width: 2000, height: 2000 })).toMatchObject({ width: 480, height: 220 });
  });

  it("keeps the light theme in the iframe", () => {
    expect(buildOembed({ ...target, theme: "light" }, null).html).toContain("?theme=light");
  });
});
