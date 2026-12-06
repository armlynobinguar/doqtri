import { describe, expect, it } from "vitest";
import { diffHref, parseVersionParam, resolveRange } from "@/lib/plan-diff/url";

describe("parseVersionParam", () => {
  it("reads v2, V2 and 2", () => {
    expect(parseVersionParam("v2")).toBe(2);
    expect(parseVersionParam("V12")).toBe(12);
    expect(parseVersionParam(" 3 ")).toBe(3);
  });

  it("refuses anything else", () => {
    for (const bad of [undefined, null, "", "v", "v0", "0", "-1", "v1.5", "2x", "v99999999", "latest"]) {
      expect(parseVersionParam(bad)).toBeNull();
    }
  });

  it("takes the first of a repeated parameter", () => {
    expect(parseVersionParam(["v4", "v1"])).toBe(4);
  });
});

describe("resolveRange", () => {
  const V = [1, 2, 3, 4, 5];

  it("defaults to previous vs latest", () => {
    expect(resolveRange({}, V)).toEqual({ ok: true, from: 4, to: 5, notice: null });
  });

  it("takes both versions from the query", () => {
    expect(resolveRange({ from: "v2", to: "v5" }, V)).toEqual({ ok: true, from: 2, to: 5, notice: null });
  });

  it("does not care about the order versions were found in", () => {
    expect(resolveRange({}, [3, 1, 2])).toMatchObject({ from: 2, to: 3 });
  });

  it("compares a lone 'to' with the version before it", () => {
    expect(resolveRange({ to: "v3" }, V)).toMatchObject({ from: 2, to: 3, notice: null });
    expect(resolveRange({ to: "v1" }, V)).toMatchObject({ from: 1, to: 2, notice: null });
  });

  it("compares a lone 'from' with the latest", () => {
    expect(resolveRange({ from: "v2" }, V)).toMatchObject({ from: 2, to: 5, notice: null });
    expect(resolveRange({ from: "v5" }, V)).toMatchObject({ from: 4, to: 5, notice: null });
  });

  it("swaps a reversed range and says so", () => {
    expect(resolveRange({ from: "v5", to: "v2" }, V)).toEqual({
      ok: true,
      from: 2,
      to: 5,
      notice: "The older version is shown first.",
    });
  });

  it("allows the same version on both sides", () => {
    expect(resolveRange({ from: "v3", to: "v3" }, V)).toMatchObject({ from: 3, to: 3, notice: null });
  });

  it("falls back for a version that does not exist, and says which", () => {
    expect(resolveRange({ from: "v9", to: "v3" }, V)).toEqual({
      ok: true,
      from: 2,
      to: 3,
      notice: "“v9” is not an anchored version.",
    });
    expect(resolveRange({ from: "nope", to: "v0" }, V)).toMatchObject({
      from: 4,
      to: 5,
      notice: "“nope” is not an anchored version; “v0” is not an anchored version.",
    });
  });

  it("needs two versions", () => {
    expect(resolveRange({}, [1])).toEqual({ ok: false, reason: "too-few-versions" });
    expect(resolveRange({ from: "v1", to: "v1" }, [])).toEqual({ ok: false, reason: "too-few-versions" });
  });
});

describe("diffHref", () => {
  it("builds the shareable URL", () => {
    expect(diffHref("doc-1", 2, 5)).toBe("/d/doc-1/diff?from=v2&to=v5");
    expect(diffHref("doc-1")).toBe("/d/doc-1/diff");
  });

  it("encodes the id", () => {
    expect(diffHref("a/b", 1, 2)).toBe("/d/a%2Fb/diff?from=v1&to=v2");
  });
});
