import { describe, expect, it } from "vitest";
import nextConfig from "./next.config";

/*
 * Framing (WP-4.8, DOQ-72): only the embeddable card says any site may frame
 * it, and no rule touches another route.
 */
describe("next.config headers", () => {
  it("lets any site frame /embed/ and no other route", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const framing = rules.filter((rule) =>
      rule.headers.some((h) => h.key.toLowerCase() === "content-security-policy" && h.value.includes("frame-ancestors")),
    );
    expect(framing.map((rule) => rule.source)).toEqual(["/embed/:path*"]);
    expect(framing[0].headers).toContainEqual({ key: "Content-Security-Policy", value: "frame-ancestors *" });
  });

  it("adds no rule for any route outside /embed/", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    expect(rules.every((rule) => rule.source.startsWith("/embed/"))).toBe(true);
  });
});
