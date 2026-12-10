// The network catalog and --contract parsing: no network.
import { Networks } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { REGISTRY_TESTNET } from "../src/keys.mjs";
import { CATALOG, networkName, parseContractSpec, resolveTargets, roleIds } from "../src/targets.mjs";

const OTHER = "CCB5DFZRFFDCIBV5H5KWO6UCVN4ZXIPUSXONMBA6HVF433SPO7YEWMSB";

describe("catalog", () => {
  it("covers every contract Doqtri depends on on testnet", () => {
    expect(CATALOG.testnet.map((c) => c.role)).toEqual([
      "registry",
      "signoff",
      "market",
      "fee-forwarder",
      "webauthn-verifier",
      "threshold-policy",
    ]);
    expect(CATALOG.testnet.find((c) => c.role === "registry").id).toBe(REGISTRY_TESTNET);
  });

  it("lists only valid, distinct contract ids", () => {
    for (const list of Object.values(CATALOG)) {
      const ids = list.map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^C[A-Z2-7]{55}$/);
    }
  });

  it("names the network from its passphrase", () => {
    expect(networkName(Networks.TESTNET)).toBe("testnet");
    expect(networkName(Networks.PUBLIC)).toBe("mainnet");
    expect(networkName("Standalone Network ; February 2017")).toBeNull();
  });
});

describe("parseContractSpec", () => {
  it("takes the catalog's provider and role for a bare known id", () => {
    expect(parseContractSpec(REGISTRY_TESTNET, CATALOG.testnet)).toEqual({ id: REGISTRY_TESTNET, provider: "registry", role: "registry" });
  });

  it("defaults an unknown id to generic, and reads an explicit provider and role", () => {
    expect(parseContractSpec(OTHER, CATALOG.testnet)).toEqual({ id: OTHER, provider: "generic", role: "contract" });
    expect(parseContractSpec(`${OTHER}:registry`)).toEqual({ id: OTHER, provider: "registry", role: "registry" });
    expect(parseContractSpec(`${OTHER}:generic:old-registry`)).toEqual({ id: OTHER, provider: "generic", role: "old-registry" });
  });

  it("refuses bad ids and unknown providers", () => {
    expect(() => parseContractSpec("GABC")).toThrow(/not a contract id/);
    expect(() => parseContractSpec(`${OTHER}:nope`)).toThrow(/unknown key provider/);
  });
});

describe("resolveTargets", () => {
  it("is the whole catalog when no contract is given", () => {
    expect(resolveTargets("testnet").map((t) => t.id)).toEqual(CATALOG.testnet.map((c) => c.id));
  });

  it("is only the given contracts when any are given", () => {
    expect(resolveTargets("testnet", [`${OTHER}:generic`])).toEqual([{ id: OTHER, provider: "generic", role: "contract" }]);
  });

  it("needs --contract on a network outside the catalog", () => {
    expect(() => resolveTargets(null)).toThrow(/pass --contract/);
  });

  it("refuses duplicates and a second registry", () => {
    expect(() => resolveTargets("testnet", [OTHER, OTHER])).toThrow(/twice/);
    expect(() => resolveTargets("testnet", [REGISTRY_TESTNET, `${OTHER}:registry`])).toThrow(/one registry/);
  });

  it("maps roles to ids for keys files", () => {
    const ids = roleIds(resolveTargets("testnet"));
    expect(Object.keys(ids).sort()).toEqual(["market", "registry", "signoff"]);
    expect(ids.registry).toBe(REGISTRY_TESTNET);
  });
});
