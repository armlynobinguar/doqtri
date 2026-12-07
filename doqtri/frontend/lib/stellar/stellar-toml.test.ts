import { afterEach, describe, expect, it, vi } from "vitest";
// The parser @stellar/stellar-sdk's own StellarToml resolver uses.
import { parse } from "smol-toml";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { buildStellarToml, ORG_GITHUB, SEP1_VERSION, type StellarTomlInput } from "./stellar-toml";

/*
 * The SEP-1 stellar.toml (WP-4.8, DOQ-60): what the builder emits for each
 * env combination, and the headers GET /.well-known/stellar.toml answers with.
 */

const SIGNING = Keypair.random();
const SIGNING_KEY = SIGNING.publicKey();
const REGISTRY = "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ";
const WEB_AUTH_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 1));
const SIGNOFF = StrKey.encodeContract(Buffer.alloc(32, 2));
const TESTNET = "Test SDF Network ; September 2015";

const BASE: StellarTomlInput = {
  networkPassphrase: TESTNET,
  siteUrl: "https://staging.doqtri.test",
  registryContractId: REGISTRY,
};

const toml = (input: Partial<StellarTomlInput> = {}) => buildStellarToml({ ...BASE, ...input });
const parsed = (input: Partial<StellarTomlInput> = {}) => parse(toml(input)) as Record<string, unknown>;

describe("buildStellarToml", () => {
  it("publishes everything once the signing key, both endpoints and the contracts are set", () => {
    const text = toml({
      signingKey: SIGNING_KEY,
      sep10: true,
      sep45: true,
      webAuthContractId: WEB_AUTH_CONTRACT,
      signoffContractId: SIGNOFF,
    });
    expect(parse(text)).toEqual({
      VERSION: SEP1_VERSION,
      NETWORK_PASSPHRASE: TESTNET,
      SIGNING_KEY,
      WEB_AUTH_ENDPOINT: "https://staging.doqtri.test/api/auth/sep10",
      WEB_AUTH_FOR_CONTRACTS_ENDPOINT: "https://staging.doqtri.test/api/auth/sep45",
      WEB_AUTH_CONTRACT_ID: WEB_AUTH_CONTRACT,
      DOCUMENTATION: {
        ORG_NAME: "Doqtri",
        ORG_URL: "https://staging.doqtri.test",
        ORG_DESCRIPTION: expect.any(String),
        ORG_GITHUB: "armlynobinguar",
      },
    });
    // The contracts are comments: listed for people, no keys SEP-1 does not define.
    expect(text).toContain(`# DoqtriRegistry: ${REGISTRY}`);
    expect(text).toContain(`# DoqtriSignoff: ${SIGNOFF}`);
  });

  it("leaves out every optional field when its env is unset, and emits no empty strings", () => {
    const text = toml({ siteUrl: "", registryContractId: undefined });
    expect(parse(text)).toEqual({
      VERSION: SEP1_VERSION,
      NETWORK_PASSPHRASE: TESTNET,
      DOCUMENTATION: { ORG_NAME: "Doqtri", ORG_DESCRIPTION: expect.any(String), ORG_GITHUB },
    });
    expect(text).not.toContain('""');
    expect(text).not.toContain("Doqtri's Soroban contracts");
  });

  it("omits the DoqtriSignoff line until that contract is deployed", () => {
    const text = toml({ signoffContractId: null });
    expect(text).toContain("DoqtriRegistry");
    expect(text).not.toContain("DoqtriSignoff");
  });

  it("advertises an endpoint only when its flag is on and what it needs is there", () => {
    expect(parsed({ sep10: true, sep45: true, webAuthContractId: WEB_AUTH_CONTRACT })).not.toHaveProperty("WEB_AUTH_ENDPOINT");
    expect(parsed({ signingKey: SIGNING_KEY })).not.toHaveProperty("WEB_AUTH_ENDPOINT");
    expect(parsed({ signingKey: SIGNING_KEY, sep10: true })).toHaveProperty("WEB_AUTH_ENDPOINT");
    // SEP-45 also needs WEB_AUTH_CONTRACT_ID.
    expect(parsed({ signingKey: SIGNING_KEY, sep45: true })).not.toHaveProperty("WEB_AUTH_FOR_CONTRACTS_ENDPOINT");
    expect(parsed({ signingKey: SIGNING_KEY, sep45: true, webAuthContractId: WEB_AUTH_CONTRACT })).toHaveProperty(
      "WEB_AUTH_FOR_CONTRACTS_ENDPOINT",
    );
  });

  it("drops a malformed key or contract ID instead of publishing it", () => {
    const secret = Keypair.random().secret();
    const text = toml({
      signingKey: secret,
      sep10: true,
      webAuthContractId: SIGNING_KEY,
      registryContractId: `${REGISTRY}\nSIGNING_KEY = "x"`,
      signoffContractId: "not-a-contract",
    });
    expect(text).not.toContain(secret);
    expect(parse(text)).not.toHaveProperty("SIGNING_KEY");
    expect(parse(text)).not.toHaveProperty("WEB_AUTH_ENDPOINT");
    expect(parse(text)).not.toHaveProperty("WEB_AUTH_CONTRACT_ID");
    expect(text).not.toContain("Doqtri's Soroban contracts");
  });

  it("escapes values, so env cannot add keys or break the file", () => {
    const passphrase = 'Odd "net" \\ ; with\nVERSION = "9"\r\t\x7f\u0001 and ünïcode';
    const doc = parsed({ networkPassphrase: passphrase });
    expect(doc.NETWORK_PASSPHRASE).toBe(passphrase);
    expect(doc.VERSION).toBe(SEP1_VERSION);
  });

  it("reduces the site URL to its origin and ignores one that is not a URL", () => {
    const docs = (siteUrl: string) => parsed({ siteUrl }).DOCUMENTATION as Record<string, unknown>;
    expect(docs('https://doqtri.test/x?"y"').ORG_URL).toBe("https://doqtri.test");
    expect(docs("javascript:alert(1)")).not.toHaveProperty("ORG_URL");
    expect(docs("not a url")).not.toHaveProperty("ORG_URL");
  });

  it("publishes ORG_URL and the endpoints over https only, plain http just for local dev", () => {
    const all = { signingKey: SIGNING_KEY, sep10: true, sep45: true, webAuthContractId: WEB_AUTH_CONTRACT };
    const plain = parsed({ ...all, siteUrl: "http://staging.doqtri.test" });
    expect(plain).not.toHaveProperty("WEB_AUTH_ENDPOINT");
    expect(plain).not.toHaveProperty("WEB_AUTH_FOR_CONTRACTS_ENDPOINT");
    expect(plain.DOCUMENTATION).not.toHaveProperty("ORG_URL");
    // The rest of the file is unaffected.
    expect(plain.SIGNING_KEY).toBe(SIGNING_KEY);
    for (const siteUrl of ["http://localhost:3000", "http://127.0.0.1:3000"]) {
      expect(parsed({ ...all, siteUrl }).WEB_AUTH_ENDPOINT).toBe(`${siteUrl}/api/auth/sep10`);
    }
  });
});

describe("GET /.well-known/stellar.toml", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers parseable TOML as text/plain, open to every origin, cached briefly", async () => {
    vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_KEY", `"${SIGNING_KEY}"\n`);
    // Since DOQ-65 the SEP-10 endpoint is advertised only once it can sign challenges.
    vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_SECRET", SIGNING.secret());
    vi.stubEnv("STELLAR_WEB_AUTH_SEP10", "1");
    vi.stubEnv("STELLAR_WEB_AUTH_SEP45", "true");
    vi.stubEnv("STELLAR_WEB_AUTH_CONTRACT_ID", WEB_AUTH_CONTRACT);
    const { GET } = await import("@/app/.well-known/stellar.toml/route");
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    const doc = parse(await res.text());
    // A dashboard value wrapped in quotes is cleaned, as elsewhere in config.ts.
    expect(doc.SIGNING_KEY).toBe(SIGNING_KEY);
    expect(doc.WEB_AUTH_ENDPOINT).toMatch(/\/api\/auth\/sep10$/);
    expect(doc.WEB_AUTH_FOR_CONTRACTS_ENDPOINT).toMatch(/\/api\/auth\/sep45$/);
    expect(doc.WEB_AUTH_CONTRACT_ID).toBe(WEB_AUTH_CONTRACT);
  });

  it("advertises no endpoint while the flags are off, and no web-auth contract (DOQ-66)", async () => {
    vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_KEY", SIGNING_KEY);
    vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_SECRET", SIGNING.secret());
    vi.stubEnv("STELLAR_WEB_AUTH_CONTRACT_ID", WEB_AUTH_CONTRACT);
    vi.stubEnv("STELLAR_WEB_AUTH_SEP10", "");
    vi.stubEnv("STELLAR_WEB_AUTH_SEP45", "0");
    const { GET } = await import("@/app/.well-known/stellar.toml/route");
    const doc = parse(await GET().text());
    expect(doc.SIGNING_KEY).toBe(SIGNING_KEY);
    expect(doc).not.toHaveProperty("WEB_AUTH_ENDPOINT");
    expect(doc).not.toHaveProperty("WEB_AUTH_FOR_CONTRACTS_ENDPOINT");
    expect(doc).not.toHaveProperty("WEB_AUTH_CONTRACT_ID");
  });

  it("leaves the SEP-45 fields out while the flag is on but the contract ID is missing (DOQ-66)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_KEY", SIGNING_KEY);
    vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_SECRET", SIGNING.secret());
    vi.stubEnv("STELLAR_WEB_AUTH_SEP45", "1");
    const { GET } = await import("@/app/.well-known/stellar.toml/route");
    const doc = parse(await GET().text());
    expect(doc).not.toHaveProperty("WEB_AUTH_FOR_CONTRACTS_ENDPOINT");
    expect(doc).not.toHaveProperty("WEB_AUTH_CONTRACT_ID");
    vi.restoreAllMocks();
  });

  it("leaves WEB_AUTH_ENDPOINT out while the signing secret is not the key's (DOQ-65)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_KEY", SIGNING_KEY);
    vi.stubEnv("STELLAR_WEB_AUTH_SIGNING_SECRET", Keypair.random().secret());
    vi.stubEnv("STELLAR_WEB_AUTH_SEP10", "1");
    const { GET } = await import("@/app/.well-known/stellar.toml/route");
    const doc = parse(await GET().text());
    expect(doc.SIGNING_KEY).toBe(SIGNING_KEY);
    expect(doc).not.toHaveProperty("WEB_AUTH_ENDPOINT");
    vi.restoreAllMocks();
  });
});
