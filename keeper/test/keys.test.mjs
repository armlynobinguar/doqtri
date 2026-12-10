import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  REGISTRY_TESTNET,
  codeKey,
  contractOf,
  describeKey,
  durabilityName,
  instanceKey,
  parseKeyLine,
  registry,
  market,
  signoff,
  variantParts,
} from "../src/keys.mjs";

// Storage keys as stellar.expert lists them for the testnet registry: the chain's own encoding.
const ON_CHAIN = {
  doc: ["gian-gabriel-pagador-plan-v2", "AAAAEAAAAAEAAAACAAAADwAAAANEb2MAAAAADgAAABxnaWFuLWdhYnJpZWwtcGFnYWRvci1wbGFuLXYy"],
  node: [["marissa-bagatsing-plan", "ship"], "AAAAEAAAAAEAAAADAAAADwAAAAROb2RlAAAADgAAABZtYXJpc3NhLWJhZ2F0c2luZy1wbGFuAAAAAAAOAAAABHNoaXA="],
  workspace: ["ca74c57c-2ddd-43b9-8891-ecf31ae13760", "AAAAEAAAAAEAAAACAAAADwAAAAlXb3Jrc3BhY2UAAAAAAAAOAAAAJGNhNzRjNTdjLTJkZGQtNDNiOS04ODkxLWVjZjMxYWUxMzc2MA=="],
  docWorkspace: ["58afddc5-e186-47de-a972-e524b8b61421", "AAAAEAAAAAEAAAACAAAADwAAAAxEb2NXb3Jrc3BhY2UAAAAOAAAAJDU4YWZkZGM1LWUxODYtNDdkZS1hOTcyLWU1MjRiOGI2MTQyMQ=="],
};
const scKey = (ledgerKey) => ledgerKey.contractData().key().toXDR("base64");

describe("registry keys", () => {
  it("encode DataKey variants exactly as the contract stores them", () => {
    expect(scKey(registry.doc(REGISTRY_TESTNET, ON_CHAIN.doc[0]))).toBe(ON_CHAIN.doc[1]);
    expect(scKey(registry.node(REGISTRY_TESTNET, ...ON_CHAIN.node[0]))).toBe(ON_CHAIN.node[1]);
    expect(scKey(registry.workspace(REGISTRY_TESTNET, ON_CHAIN.workspace[0]))).toBe(ON_CHAIN.workspace[1]);
    expect(scKey(registry.docWorkspace(REGISTRY_TESTNET, ON_CHAIN.docWorkspace[0]))).toBe(ON_CHAIN.docWorkspace[1]);
  });

  it("are persistent contract data of the given contract", () => {
    const k = registry.doc(REGISTRY_TESTNET, "x");
    expect(k.switch().name).toBe("contractData");
    expect(durabilityName(k)).toBe("persistent");
    expect(contractOf(k)).toBe(REGISTRY_TESTNET);
  });
});

describe("instance and code keys", () => {
  it("instance is the persistent ContractInstance key", () => {
    const k = instanceKey(REGISTRY_TESTNET);
    expect(k.contractData().key().switch().name).toBe("scvLedgerKeyContractInstance");
    expect(durabilityName(k)).toBe("persistent");
    expect(describeKey(k)).toBe("instance");
    expect(variantParts(k)).toBeNull();
  });

  it("code is keyed by the wasm hash and counts as persistent", () => {
    const hash = Buffer.alloc(32, 0xab);
    const k = codeKey(hash);
    expect(k.switch().name).toBe("contractCode");
    expect(k.contractCode().hash().equals(hash)).toBe(true);
    expect(durabilityName(k)).toBe("persistent");
    expect(contractOf(k)).toBeNull();
    expect(describeKey(k)).toBe(`code ${"ab".repeat(8)}…`);
  });
});

describe("parseKeyLine", () => {
  const c = REGISTRY_TESTNET;
  const same = (a, b) => expect(a.toXDR("base64")).toBe(b.toXDR("base64"));

  it("reads every line form", () => {
    same(parseKeyLine("abc", c), registry.doc(c, "abc"));
    same(parseKeyLine("  doc abc  ", c), registry.doc(c, "abc"));
    same(parseKeyLine("node abc ship", c), registry.node(c, "abc", "ship"));
    same(parseKeyLine("node\tabc\tnode with spaces", c), registry.node(c, "abc", "node with spaces"));
    same(parseKeyLine("workspace w1", c), registry.workspace(c, "w1"));
    same(parseKeyLine("docws abc", c), registry.docWorkspace(c, "abc"));
    const raw = registry.node(c, "d", "n");
    same(parseKeyLine(`xdr:${raw.toXDR("base64")}`, c), raw);
  });

  it("skips blanks and comments, refuses malformed lines", () => {
    expect(parseKeyLine("", c)).toBeNull();
    expect(parseKeyLine("   # a comment", c)).toBeNull();
    expect(() => parseKeyLine("node only-doc", c)).toThrow(/cannot read/);
    expect(() => parseKeyLine("bogus a b", c)).toThrow(/cannot read/);
  });

  it("reads signoff and market lines for their own contracts", () => {
    const ids = {
      registry: c,
      signoff: "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD",
      market: "CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2",
    };
    const buyer = "GATIH76SLMO4USROC7KTUCNMBTBRSTGBVHCMNXLGEZRK4CKEFP5SLM2X";
    same(parseKeyLine("doc abc", ids), registry.doc(c, "abc"));
    same(parseKeyLine("reviewers abc", ids), signoff.reviewers(ids.signoff, "abc"));
    same(parseKeyLine("attest abc 2", ids), signoff.attestations(ids.signoff, "abc", 2));
    same(parseKeyLine("template t1", ids), market.template(ids.market, "t1"));
    same(parseKeyLine(`purchase t1 ${buyer}`, ids), market.purchase(ids.market, "t1", buyer));
  });

  it("refuses a line for a contract that is not kept, and a bad version", () => {
    expect(() => parseKeyLine("reviewers abc", c)).toThrow(/no signoff contract/);
    expect(() => parseKeyLine("attest abc 0", { registry: c, signoff: c })).toThrow(/version of 1 or more/);
  });
});

describe("describeKey / variantParts", () => {
  it("labels variant keys", () => {
    const k = registry.node(REGISTRY_TESTNET, "d", "n");
    expect(describeKey(k)).toBe("Node(d, n)");
    expect(variantParts(k)).toEqual(["Node", "d", "n"]);
  });

  it("reads temporary durability", () => {
    const k = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: instanceKey(REGISTRY_TESTNET).contractData().contract(),
        key: xdr.ScVal.scvSymbol("Nonce"),
        durability: xdr.ContractDataDurability.temporary(),
      }),
    );
    expect(durabilityName(k)).toBe("temporary");
    expect(describeKey(k)).toBe("Nonce");
  });
});

describe("signoff keys", () => {
  const SIGNOFF = "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD";

  it("builds Reviewers(doc_id) as Vec[Symbol, String]", () => {
    const key = signoff.reviewers(SIGNOFF, "doc-1");
    expect(scValToNative(key.contractData().key())).toEqual(["Reviewers", "doc-1"]);
    expect(key.contractData().key().vec()[1].switch().name).toBe("scvString");
    expect(durabilityName(key)).toBe("persistent");
    expect(contractOf(key)).toBe(SIGNOFF);
  });

  it("builds Attestations(doc_id, version) with the version as u32", () => {
    const key = signoff.attestations(SIGNOFF, "doc-1", 3);
    const parts = key.contractData().key().vec();
    expect(parts[1].switch().name).toBe("scvString");
    expect(parts[2].switch().name).toBe("scvU32");
    expect(parts[2].u32()).toBe(3);
    expect(describeKey(key)).toBe("Attestations(doc-1, 3)");
  });
});

describe("market keys", () => {
  const MARKET = "CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2";
  const BUYER = "GATIH76SLMO4USROC7KTUCNMBTBRSTGBVHCMNXLGEZRK4CKEFP5SLM2X";

  it("builds Template(template_id)", () => {
    expect(scValToNative(market.template(MARKET, "t-1").contractData().key())).toEqual(["Template", "t-1"]);
  });

  it("builds Purchase(template_id, buyer) with the buyer as an Address", () => {
    const key = market.purchase(MARKET, "t-1", BUYER);
    const parts = key.contractData().key().vec();
    expect(parts[2].switch().name).toBe("scvAddress");
    expect(scValToNative(key.contractData().key())).toEqual(["Purchase", "t-1", BUYER]);
    expect(describeKey(key)).toBe(`Purchase(t-1, ${BUYER})`);
  });
});
