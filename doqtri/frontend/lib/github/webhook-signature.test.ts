import { afterEach, describe, expect, it, vi } from "vitest";
import { appSecret, connectionSecret, signBody, verifySignature } from "@/lib/github/webhook-signature";

/* GitHub's X-Hub-Signature-256 (DOQ-76). */

const SECRET = "It's a Secret to Everybody";
// GitHub's documented example: this body and secret give this signature
// (docs.github.com, "Validating webhook deliveries").
const BODY = "Hello, World!";
const GITHUB_EXAMPLE = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("verifySignature", () => {
  it("accepts GitHub's documented example", () => {
    expect(verifySignature(BODY, GITHUB_EXAMPLE, SECRET)).toBe(true);
    expect(signBody(BODY, SECRET)).toBe(GITHUB_EXAMPLE);
  });

  it("accepts the header in upper case or with surrounding space", () => {
    expect(verifySignature(BODY, ` ${GITHUB_EXAMPLE.toUpperCase().replace("SHA256", "sha256")} `, SECRET)).toBe(true);
  });

  it("refuses a body changed by one byte", () => {
    expect(verifySignature("Hello, World?", GITHUB_EXAMPLE, SECRET)).toBe(false);
  });

  it("refuses another secret", () => {
    expect(verifySignature(BODY, GITHUB_EXAMPLE, `${SECRET}!`)).toBe(false);
  });

  it("refuses a missing, malformed or SHA-1 header, and an empty secret", () => {
    for (const header of [null, "", "sha256=", "sha256=zz", GITHUB_EXAMPLE.slice(0, -2), "sha1=0123456789abcdef0123456789abcdef01234567"]) {
      expect(verifySignature(BODY, header, SECRET)).toBe(false);
    }
    expect(verifySignature(BODY, GITHUB_EXAMPLE, "")).toBe(false);
  });

  it("works on raw bytes as well as strings", () => {
    expect(verifySignature(new TextEncoder().encode(BODY), GITHUB_EXAMPLE, SECRET)).toBe(true);
  });
});

describe("secrets", () => {
  const SEED = "s".repeat(40);

  it("derives one stable secret per connection from the seed", () => {
    const a = connectionSecret("50000000-0000-4000-8000-000000000001", SEED);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(connectionSecret("50000000-0000-4000-8000-000000000001", SEED)).toBe(a);
    expect(connectionSecret("50000000-0000-4000-8000-000000000002", SEED)).not.toBe(a);
    expect(connectionSecret("50000000-0000-4000-8000-000000000001", `${SEED}x`)).not.toBe(a);
  });

  it("has no secret without a seed, or with a short one", () => {
    expect(connectionSecret("c", null)).toBeNull();
    vi.stubEnv("GITHUB_WEBHOOK_SEED", "short");
    expect(connectionSecret("c")).toBeNull();
    vi.stubEnv("GITHUB_WEBHOOK_SEED", SEED);
    expect(connectionSecret("c")).toBe(connectionSecret("c", SEED));
  });

  it("reads the app secret only when it is long enough", () => {
    vi.stubEnv("GITHUB_APP_WEBHOOK_SECRET", "too-short");
    expect(appSecret()).toBeNull();
    vi.stubEnv("GITHUB_APP_WEBHOOK_SECRET", "a".repeat(32));
    expect(appSecret()).toBe("a".repeat(32));
  });
});
