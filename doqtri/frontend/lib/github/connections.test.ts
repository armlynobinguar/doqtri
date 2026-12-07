import { afterEach, describe, expect, it, vi } from "vitest";
import { parseRepo, webhookSetup, webhookUrl } from "@/lib/github/connections";

/* Connecting a repository (DOQ-76). */

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseRepo", () => {
  it("takes owner/name or a github.com URL, lower-cased", () => {
    expect(parseRepo("Acme/Rocket")).toBe("acme/rocket");
    expect(parseRepo(" https://github.com/Acme/Rocket ")).toBe("acme/rocket");
    expect(parseRepo("https://github.com/acme/rocket.git")).toBe("acme/rocket");
    expect(parseRepo("https://www.github.com/acme/rocket/")).toBe("acme/rocket");
  });

  it("refuses anything else", () => {
    for (const bad of ["", "acme", "acme/rocket/issues", "https://gitlab.com/acme/rocket", "../etc", "acme/..", "acme rocket/x", 7, null]) {
      expect(parseRepo(bad)).toBeNull();
    }
  });
});

describe("webhookSetup", () => {
  it("gives the connection's own payload URL, its derived secret and the three events", () => {
    vi.stubEnv("GITHUB_WEBHOOK_SEED", "s".repeat(40));
    const setup = webhookSetup("50000000-0000-4000-8000-000000000001", "https://doqtri.example/");
    expect(setup).toMatchObject({
      payloadUrl: "https://doqtri.example/api/github/webhook?c=50000000-0000-4000-8000-000000000001",
      contentType: "application/json",
      events: ["pull_request", "check_suite", "status"],
    });
    expect(setup.secret).toMatch(/^[0-9a-f]{64}$/);
  });

  it("has no secret when the server has no seed", () => {
    vi.stubEnv("GITHUB_WEBHOOK_SEED", "");
    expect(webhookSetup("c").secret).toBeNull();
    expect(webhookUrl("c", "https://a.example")).toBe("https://a.example/api/github/webhook?c=c");
  });
});
