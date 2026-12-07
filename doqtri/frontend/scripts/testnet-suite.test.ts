import { Address, Keypair, SorobanDataBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { ON_RECORD, errorIn, hostError, markdown, retarget, signoffKeyLine, targets } from "./testnet-suite.mjs";

const SIGNOFF = "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD";
const account = Keypair.random().publicKey();
const hash = (n: number) => n.toString(16).padStart(64, "0");

/** One transaction as the suite records it once Horizon has answered. */
const tx = (n: number, kind: string, successful: boolean | null = true, expected = "success", detail = `detail ${n}`) => ({
  kind,
  detail,
  role: "owner-1",
  account,
  hash: hash(n),
  expected,
  ...(successful === null ? {} : { successful, ledger: 6119000 + n, time: "2026-12-07T05:00:00Z", feeCharged: 1000 }),
});

function evidence(extra: object = {}) {
  const e = {
    runId: "20261207T050000",
    startedAt: "2026-12-07T05:00:00.000Z",
    finishedAt: "2026-12-07T05:30:00.000Z",
    complete: true,
    error: null as string | null,
    network: { passphrase: "Test SDF Network ; September 2015", rpc: "rpc", horizon: "horizon", registry: "C1", signoff: "C2", registryWasmBefore: "ab", registryWasmAfter: "ab" },
    verifier: { package: "@usedoqtri/stellar-verify@0.1.0", resolved: "https://registry.npmjs.org/x.tgz", integrity: "sha512-x" },
    accounts: [
      { role: "keeper-operator", account, fundedInThisRun: true, createdBy: account, createdAt: "2026-12-07T05:00:00Z", createdTx: hash(900) },
      { role: "owner-1", account, fundedInThisRun: false },
    ],
    signIns: [{ role: "owner-1", account, endpoint: "https://staging.doqtri.xyz/api/auth/sep10", challengeStatus: 200, tokenStatus: 200, tokenIssuer: "iss", tokenSubjectIsAccount: true, sessionStatus: 200, sessionAddressIsAccount: true }],
    documents: [{ docId: "doc-a", owner: "owner-1", versions: [{ version: 1, file: "docs/sprint-2/evidence/e2e-20261207T050000/doc-a-v1.md", sha256: "aa", tx: hash(1), ledger: 1 }] }],
    refusals: [
      { name: "a duplicate attestation", call: "attest(doc-a, 1, reviewer-01)", role: "reviewer-01", account, expectedError: "Error(Contract, #6)", errorName: "AlreadyAttested", simulationError: "Error(Contract, #6)", hash: hash(5), onChainStatus: "FAILED", onChainError: "Error(Contract, #6)" },
      { name: "read wrongly", call: "attest(doc-a, 9, reviewer-01)", role: "reviewer-01", account, expectedError: "Error(Contract, #5)", errorName: "InvalidVersion", simulationError: "Error(Contract, #5)", hash: hash(6), onChainStatus: "FAILED", onChainError: null },
    ],
    keeper: [{ step: "extend", note: "Forced.", command: "node keeper/bin/doqtri-keeper.mjs extend", exitCode: 0, report: "docs/sprint-2/evidence/e2e-20261207T050000/keeper-extend.json", latestLedger: 6119500, counts: { inspected: 3, extended: 3 }, transactions: [hash(7)] }],
    verifications: [
      { what: "file", command: "npx v file a.md doc-a", expected: "match", result: "match", exitCode: 0, reasons: ["ok"] },
      { what: "tampered", command: "npx v file t.md doc-a", expected: "mismatch", result: "mismatch", exitCode: 1, reasons: ["differs"] },
      { what: "rpc down", command: "npx v document doc-a", expected: "match", result: "unavailable", exitCode: 3, reasons: ["RPC"] },
    ],
    transactions: [
      tx(1, "register_document"),
      tx(2, "add_reviewer"),
      tx(3, "attest"),
      tx(4, "remove_reviewer"),
      tx(5, "refused attest", false, "failed"),
      tx(6, "refused attest", false, "failed"),
      tx(7, "keeper extend"),
      tx(8, "attest", false), // sent, but Horizon shows it failed
      tx(9, "attest", null), // Horizon has no record of it
      tx(10, "add_reviewer", true, "success", "reviewer-01 on doc-cap"),
      tx(11, "attest", true, "success", "doc-cap v1"),
      tx(12, "remove_reviewer", true, "success", "reviewer-01 from doc-cap"),
    ],
    targets: [] as ReturnType<typeof targets>,
    feesChargedStroops: 11000,
    ...extra,
  };
  e.targets = targets(e);
  return e;
}

const got = (rows: ReturnType<typeof targets>, target: string) => rows.find((r) => r.target === target);

describe("testnet suite targets", () => {
  const rows = targets(evidence());

  it("counts only the transactions Horizon shows as successful", () => {
    expect(got(rows, "Testnet transactions from the suite")).toMatchObject({ needed: 120, got: 8, met: false });
    expect(got(rows, "Testnet transactions from the suite")?.note).toContain("2 more failed on purpose");
    expect(got(rows, "Attestations")).toMatchObject({ needed: 20, got: 2, met: false });
    expect(got(rows, "Reviewer assignments")).toMatchObject({ needed: 10, got: 2 });
    expect(got(rows, "Reviewer removals")).toMatchObject({ needed: 1, got: 2, met: true });
  });

  it("shows the run's own TTL extensions apart from those on record, each with who signed it and its source", () => {
    expect(ON_RECORD.reduce((n, r) => n + r.count, 0)).toBe(58);
    const all = got(rows, "TTL-extension transactions");
    expect(all).toMatchObject({ got: "1 + 58 on record", met: true });
    expect(all?.note).toContain("1 on 2026-12-03 by a Friendbot-funded throwaway account made for that keeper run ([keeper.md](../keeper.md))");
    expect(all?.note).toContain("57 on 2026-12-07 by Doqtri's own deployer account, in one keeper run ([keeper-extend-2026-12-07.md](keeper-extend-2026-12-07.md))");
    const throwaway = got(rows, "TTL extensions signed by a throwaway account that is not Doqtri's deployer");
    expect(throwaway).toMatchObject({ got: "1 + 1 on record", met: true });
    expect(throwaway?.note).toContain("Friendbot-funded, key generated by the suite, not the deployer, not an admin of either contract, owner of no document");
    expect(throwaway?.note).not.toContain("57");
    // Short of 20 without a run of its own: the on-record ones alone meet it, and the row says so in two numbers.
    expect(got(targets(evidence({ transactions: [] })), "TTL-extension transactions")).toMatchObject({ got: "0 + 58 on record", met: true });
    expect(JSON.stringify(rows)).not.toMatch(/unrelated|third.party|other than Doqtri/);
  });

  it("counts a verification only when its result is the expected one", () => {
    expect(got(rows, "Verifications")).toMatchObject({ needed: 10, got: 2, met: false });
  });

  it("counts a refusal only when the failed transaction carries the expected error", () => {
    expect(got(rows, "Refusals shown by a failed transaction")).toMatchObject({ needed: 5, got: 1, met: false });
  });
});

describe("testnet suite evidence", () => {
  it("links every hash to stellar.expert and marks what was unexpected", () => {
    const md = markdown(evidence());
    for (const n of [1, 5, 7, 9, 900]) expect(md).toContain(`[\`${hash(n)}\`](https://stellar.expert/explorer/testnet/tx/${hash(n)})`);
    expect(md).toContain("**Result: complete.**");
    expect(md).toContain("| Attestations | 20 | 2 | SHORT |");
    expect(md).toContain("| TTL-extension transactions | 20 | 1 + 58 on record | met |");
    expect(md).toContain("1 of the 2 attestations and 1 of the 2 assignments are on one document");
    expect(md).toContain("and 1 of its reviewers were removed right after they signed");
    expect(md).toContain("The other documents have 1 attestations and 1 assignments. The transaction total includes the 1 the keeper sent.");
    expect(md).toContain("[e2e-20261207T050000.json](e2e-20261207T050000.json)");
    expect(md).not.toMatch(/unrelated|restore/);
    expect(md).toContain("| not found |");
    expect(md).toContain("asked Friendbot to create them: 1 in this run");
    expect(md).toContain("**unavailable**");
    expect(md).toContain("none read");
    expect(md).toContain("[doc-a-v1.md](e2e-20261207T050000/doc-a-v1.md)");
    expect(md).toContain("0.0011 XLM");
  });

  it("says why a run is not complete, and never prints a secret key", () => {
    const md = markdown(evidence({ complete: false, error: "Friendbot refused owner-1: HTTP 429" }));
    expect(md).toContain("**Result: not complete.** Friendbot refused owner-1: HTTP 429");
    expect(md).not.toMatch(/\bS[A-Z2-7]{55}\b/);
  });
});

describe("testnet suite chain helpers", () => {
  it("reads the contract or host error out of an error text", () => {
    expect(errorIn("HostError: Error(Contract, #6)\n\nEvent log (newest first):")).toBe("Error(Contract, #6)");
    expect(errorIn("HostError: Error(Auth, InvalidAction)")).toBe("Error(Auth, InvalidAction)");
    expect(errorIn("timeout\nmore")).toBe("timeout");
  });

  it("reads the same text from a failed transaction's diagnostic events", () => {
    const event = (topics: xdr.ScVal[]) =>
      new xdr.DiagnosticEvent({
        inSuccessfulContractCall: false,
        event: new xdr.ContractEvent({
          ext: new xdr.ExtensionPoint(0),
          contractId: null,
          type: xdr.ContractEventType.diagnostic(),
          body: new xdr.ContractEventBody(0, new xdr.ContractEventV0({ topics, data: xdr.ScVal.scvVoid() })),
        }),
      });
    const failed = (error: xdr.ScError) => event([xdr.ScVal.scvSymbol("host_fn_failed"), xdr.ScVal.scvError(error)]);
    const noise = event([xdr.ScVal.scvSymbol("fn_call"), xdr.ScVal.scvSymbol("attest")]);
    expect(hostError([noise, failed(xdr.ScError.sceContract(6))])).toBe("Error(Contract, #6)");
    expect(hostError([failed(xdr.ScError.sceAuth(xdr.ScErrorCode.scecInvalidAction()))])).toBe("Error(Auth, InvalidAction)");
    expect(hostError([noise])).toBeNull();
    expect(hostError(undefined)).toBeNull();
  });

  it("builds DoqtriSignoff keys as the contract stores them", () => {
    const decode = (line: string) => {
      const data = xdr.LedgerKey.fromXDR(line.slice(4), "base64").contractData();
      return [Address.fromScAddress(data.contract()).toString(), data.durability().name, scValToNative(data.key())];
    };
    expect(signoffKeyLine("Reviewers", "doc-a").startsWith("xdr:")).toBe(true);
    expect(decode(signoffKeyLine("Reviewers", "doc-a"))).toEqual([SIGNOFF, "persistent", ["Reviewers", "doc-a"]]);
    expect(decode(signoffKeyLine("Attestations", "doc-a", 2))).toEqual([SIGNOFF, "persistent", ["Attestations", "doc-a", 2]]);
  });

  it("points a twin's footprint at another document and version, with room to spare", () => {
    const key = (line: string) => xdr.LedgerKey.fromXDR(line.slice(4), "base64");
    const instance = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(SIGNOFF).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent(),
      }),
    );
    const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 1) }));
    const other = key(signoffKeyLine("Reviewers", "doc-other"));
    const data = new SorobanDataBuilder()
      .setReadOnly([instance, code, other, key(signoffKeyLine("Reviewers", "doc-a"))])
      .setReadWrite([key(signoffKeyLine("Attestations", "doc-a", 1))])
      .setResources(1000, 20, 30)
      .build();
    const twin = { data, fee: 500, docId: "doc-a" };
    const labels = (keys: xdr.LedgerKey[]) =>
      keys.map((k) => (k.switch().name === "contractCode" ? "code" : k.contractData().key().switch().name === "scvVec" ? scValToNative(k.contractData().key()).join(" ") : "instance"));

    const out = retarget(twin, "doc-b", 99);
    const built = new SorobanDataBuilder(out.toXDR());
    expect(labels(built.getReadOnly())).toEqual(["instance", "code", "Reviewers doc-other", "Reviewers doc-b"]);
    expect(labels(built.getReadWrite())).toEqual(["Attestations doc-b 99"]);
    expect(out.resources().instructions()).toBe(3000);
    expect(out.resources().writeBytes()).toBe(30);
    expect(out.resourceFee().toString()).toBe("1500");

    // No version given (add_reviewer, remove_reviewer): a version in a key stays as it is.
    expect(labels(new SorobanDataBuilder(retarget(twin, "doc-b", undefined).toXDR()).getReadWrite())).toEqual(["Attestations doc-b 1"]);
    // Version 0 is a version to point at, not "none".
    expect(labels(new SorobanDataBuilder(retarget(twin, "doc-a", 0).toXDR()).getReadWrite())).toEqual(["Attestations doc-a 0"]);
  });
});
