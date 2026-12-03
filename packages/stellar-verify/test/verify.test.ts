// Every result kind of every check, against the fake RPC over HTTP.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";

import { VerifyError, verifyAttestation, verifyBundle, verifyDocument, verifyFile, type Bundle } from "../src/index.ts";
import { FakeRpc, TESTNET, serve } from "./fake-rpc.ts";

const OWNER = "GBXMQW5FUSD7NZPWBUXYX6TG5J2DDCBAUZJSQAWRXF3SQ3UWALHJ3NLI";
const REVIEWER = "GBQVM6Z4UC4TZ6OSILYA53NCMKAJWFW64MP6W6F5NYCUZP7Z3BVJK4A6";
const STRANGER = "GCTXTWBZULSU6I5MUHRZOP2DQCMI76C2K5MUHLS3MCWJYWNBEWIDI3XE";
const OTHER_CONTRACT = "CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2";

const FILE_PATH = new URL("fixtures/doq64-fixture.md", import.meta.url).pathname;
const FILE = readFileSync(FILE_PATH);
const FILE_SHA = "5daa112a0e8a7caf86c3757ed03f42a15614cded2adae70b1e7c9a4014a97157";
const DOC = "doq64-verify-202612031656";
const STAGING_DOC = "7f290b08-f512-46bc-80b7-46644fe8a23d";
const STAGING_V2 = "b770a8c46c6ab2ac2e901435aa612ae6347e778aad696d475ff1197d429ff104";
const NOTE = "c0319c2093f095d2589029501fdf06f8d9c4a1e79da6a78b46b1b8bf5b595586";

const fake = new FakeRpc();
fake.docs.set(DOC, { version: 1, sha256: FILE_SHA, owner: OWNER });
// The staging note has since moved on to v3, so its v2 bundle rests on the transaction.
fake.docs.set(STAGING_DOC, { version: 3, sha256: "11".repeat(32), owner: OWNER });
fake.docs.set("archived-doc", { version: 1, sha256: FILE_SHA, owner: OWNER });
fake.archived.add("archived-doc");
fake.reviewers.set(DOC, [REVIEWER, OWNER]);
fake.attestations.push({ docId: DOC, version: 1, reviewer: REVIEWER, noteHash: NOTE, contentHash: FILE_SHA, ledger: 6052909 });
const DOC_TX = fake.addTransaction("tx-d909566c.json");
const STAGING_TX = fake.addTransaction("tx-25bf1b34.json");

let rpcUrl = "";
let close: () => Promise<void>;
before(async () => ({ url: rpcUrl, close } = await serve(fake)));
after(() => close());

const DOWN = { rpcUrl: "http://127.0.0.1:1" };
const on = () => ({ rpcUrl });

function bundle(overrides: Partial<Bundle> = {}): Bundle {
  return {
    format: "doqtri-bundle/v1",
    doc_id: DOC,
    version: 1,
    sha256: FILE_SHA,
    tx_hash: DOC_TX,
    ledger: 6052906,
    network_passphrase: TESTNET.passphrase,
    registry_contract_id: TESTNET.registry,
    signoff_contract_id: TESTNET.signoff,
    exported_at: "2026-12-03T09:00:00.000Z",
    ...overrides,
  };
}

const staging = (overrides: Partial<Bundle> = {}) =>
  bundle({ doc_id: STAGING_DOC, version: 2, sha256: STAGING_V2, tx_hash: STAGING_TX, ledger: 6050639, ...overrides });

function refused(code: string) {
  return (e: unknown) => e instanceof VerifyError && e.code === code;
}

// --- document and file

test("document: anchored is a match, with the chain's record", async () => {
  const r = await verifyDocument(DOC, on());
  assert.equal(r.result, "match");
  assert.deepEqual(r.document, { version: 1, sha256: FILE_SHA, owner: OWNER, updatedAt: 1_796_000_000 });
});

test("document: not on the registry is a mismatch", async () => {
  const r = await verifyDocument("never-anchored", on());
  assert.equal(r.result, "mismatch");
  assert.match(r.reasons[0]!, /not anchored/);
});

test("document: a wrong expected version is a mismatch", async () => {
  const r = await verifyDocument(DOC, { ...on(), expected: { version: 2 } });
  assert.equal(r.result, "mismatch");
  assert.deepEqual(r.reasons, ["the current version on chain is v1, expected v2"]);
});

test("document: an archived entry is unavailable", async () => {
  const r = await verifyDocument("archived-doc", on());
  assert.equal(r.result, "unavailable");
  assert.match(r.reasons[0]!, /archived/);
});

test("document: RPC down is unavailable", async () => {
  const r = await verifyDocument(DOC, DOWN);
  assert.equal(r.result, "unavailable");
  assert.match(r.reasons[0]!, /did not answer getNetwork/);
});

test("document: an RPC on another network is refused", async () => {
  fake.passphrase = "Public Global Stellar Network ; September 2015";
  try {
    await assert.rejects(verifyDocument(DOC, on()), refused("WRONG_NETWORK"));
  } finally {
    fake.passphrase = TESTNET.passphrase;
  }
});

test("document: a malformed id is refused before any read", async () => {
  await assert.rejects(verifyDocument("not a doc id!", DOWN), refused("BAD_INPUT"));
});

test("file: the anchored bytes match, by path or by bytes", async () => {
  const byPath = await verifyFile(FILE_PATH, DOC, on());
  assert.equal(byPath.result, "match");
  assert.equal(byPath.sha256, FILE_SHA);
  assert.equal((await verifyFile(new Uint8Array(FILE), DOC, on())).result, "match");
});

test("file: one changed byte is a mismatch", async () => {
  const changed = new Uint8Array(FILE);
  changed[10] = changed[10]! ^ 0x01;
  const r = await verifyFile(changed, DOC, on());
  assert.equal(r.result, "mismatch");
  assert.notEqual(r.sha256, FILE_SHA);
  assert.match(r.reasons[0]!, /differs from the anchored hash of the current version v1/);
});

test("file: an unreadable path is refused", async () => {
  await assert.rejects(verifyFile("/no/such/file", DOC, on()), refused("BAD_INPUT"));
});

// --- bundle

test("bundle: the current version matches on state, and its transaction checks out", async () => {
  const r = await verifyBundle(bundle(), on());
  assert.equal(r.result, "match", r.reasons.join("; "));
  assert.equal(r.transaction?.result, "match");
  assert.equal(r.transaction?.fn, "register_document");
});

test("bundle: JSON text is accepted too", async () => {
  assert.equal((await verifyBundle(JSON.stringify(bundle()), on())).result, "match");
});

test("bundle: an older version matches on its transaction (through the FeeForwarder)", async () => {
  const r = await verifyBundle(staging(), on());
  assert.equal(r.result, "match", r.reasons.join("; "));
  assert.match(r.reasons[0]!, /update_document via the FeeForwarder, ledger 6050639/);
  assert.match(r.reasons.at(-1)!, /moved on to v3/);
});

test("bundle: a changed hash is a mismatch, current or older version", async () => {
  const current = await verifyBundle(bundle({ sha256: "00".repeat(32) }), on());
  assert.equal(current.result, "mismatch");
  const older = await verifyBundle(staging({ sha256: "00".repeat(32) }), on());
  assert.equal(older.result, "mismatch");
  assert.match(older.reasons.join(" "), /anchored SHA-256 b770a8c4/);
});

test("bundle: a wrong version, ledger or document in the claim is a mismatch", async () => {
  const future = await verifyBundle(bundle({ version: 2 }), on());
  assert.equal(future.result, "mismatch");
  assert.match(future.reasons.join(" "), /claims v2, but the document is at v1/);
  const version = await verifyBundle(staging({ version: 1 }), on());
  assert.equal(version.result, "mismatch");
  assert.match(version.reasons.join(" "), /at version 2, not v1/);
  const ledger = await verifyBundle(staging({ ledger: 6050640 }), on());
  assert.equal(ledger.result, "mismatch");
  assert.match(ledger.reasons.join(" "), /closed in ledger 6050639, not 6050640/);
  const otherDoc = await verifyBundle(bundle({ tx_hash: STAGING_TX, ledger: 6050639 }), on());
  assert.equal(otherDoc.result, "mismatch");
  assert.match(otherDoc.reasons.join(" "), /does not anchor doq64-verify/);
});

test("bundle: a failed transaction is a mismatch", async () => {
  const failed = fake.addTransaction("tx-25bf1b34.json", { status: "FAILED", txHash: "ee".repeat(32) });
  const r = await verifyBundle(staging({ tx_hash: failed }), on());
  assert.equal(r.result, "mismatch");
  assert.match(r.reasons.join(" "), /failed on chain/);
});

test("bundle: an older version whose transaction is past RPC retention is unavailable", async () => {
  const r = await verifyBundle(staging({ tx_hash: "ab".repeat(32), ledger: 5_000_000 }), on());
  assert.equal(r.result, "unavailable");
  assert.match(r.reasons.join(" "), /not in the RPC's retention window .* about 7 days/);
});

test("bundle: the FeeForwarder still counts when the default registry and network are named explicitly", async () => {
  const r = await verifyBundle(staging(), { ...on(), registry: TESTNET.registry, networkPassphrase: TESTNET.passphrase });
  assert.equal(r.result, "match", r.reasons.join("; "));
  assert.equal(r.transaction?.fn, "update_document");
});

test("bundle: a transaction not found past the RPC's latest ledger (RPC behind) is unavailable", async () => {
  const r = await verifyBundle(staging({ tx_hash: "ab".repeat(32), ledger: 6_200_000 }), on());
  assert.equal(r.result, "unavailable");
  assert.match(r.reasons.join(" "), /has only reached ledger 6120000/);
});

test("bundle: a transaction missing inside the retention window is a mismatch", async () => {
  const r = await verifyBundle(staging({ tx_hash: "ab".repeat(32), ledger: 6_100_000 }), on());
  assert.equal(r.result, "mismatch");
});

test("bundle: an older version with no transaction is unavailable (insufficient data)", async () => {
  const r = await verifyBundle(staging({ tx_hash: null, ledger: null }), on());
  assert.equal(r.result, "unavailable");
  assert.match(r.reasons.join(" "), /registry keeps only the latest hash/);
});

test("bundle: the current version still matches when its transaction is past retention", async () => {
  const r = await verifyBundle(bundle({ tx_hash: "ab".repeat(32), ledger: 5_000_000 }), on());
  assert.equal(r.result, "match");
  assert.equal(r.transaction?.result, "unavailable");
});

test("bundle: RPC down is unavailable", async () => {
  const r = await verifyBundle(bundle(), DOWN);
  assert.equal(r.result, "unavailable");
});

test("bundle: with a file, the file must hash to the bundle", async () => {
  assert.equal((await verifyBundle(bundle(), { ...on(), file: FILE_PATH })).result, "match");
  const changed = new Uint8Array(FILE);
  changed[0] = changed[0]! ^ 0x20;
  const r = await verifyBundle(bundle(), { ...on(), file: changed });
  assert.equal(r.result, "mismatch");
  assert.match(r.reasons[0]!, /the file's SHA-256 .* is not the bundle's/);
});

test("bundle: another network or contract is refused before any read", async () => {
  await assert.rejects(verifyBundle(bundle({ network_passphrase: "Public Global Stellar Network ; September 2015" }), DOWN), refused("WRONG_NETWORK"));
  await assert.rejects(verifyBundle(bundle({ registry_contract_id: OTHER_CONTRACT }), DOWN), refused("WRONG_CONTRACT"));
  await assert.rejects(verifyBundle(bundle({ signoff_contract_id: OTHER_CONTRACT }), DOWN), refused("WRONG_CONTRACT"));
});

test("bundle: a registry the caller names explicitly is trusted instead", async () => {
  // The override is what the caller trusts; the fake has no such contract, so the read finds nothing.
  const r = await verifyBundle(bundle({ registry_contract_id: OTHER_CONTRACT }), { ...on(), registry: OTHER_CONTRACT });
  assert.notEqual(r.result, "match");
  assert.equal(r.registry, OTHER_CONTRACT);
});

test("bundle: a malformed bundle is refused", async () => {
  await assert.rejects(verifyBundle("{", on()), refused("BAD_INPUT"));
  await assert.rejects(verifyBundle({ ...bundle(), sha256: "XYZ" }, on()), refused("BAD_INPUT"));
});

// --- attestation

test("attestation: a signed attestation is a match, with its record", async () => {
  const r = await verifyAttestation(DOC, 1, REVIEWER, on());
  assert.equal(r.result, "match");
  assert.deepEqual(r.attestation, {
    version: 1,
    reviewer: REVIEWER,
    noteHash: NOTE,
    contentHash: FILE_SHA,
    ledger: 6052909,
    timestamp: 1_796_000_000,
  });
});

test("attestation: an unknown reviewer is a clear negative", async () => {
  const r = await verifyAttestation(DOC, 1, STRANGER, on());
  assert.equal(r.result, "mismatch");
  assert.equal(r.reviewerListed, false);
  assert.match(r.reasons[0]!, /^no attestation: .* not on its reviewer list/);
});

test("attestation: a listed reviewer who has not signed this version is a mismatch", async () => {
  const r = await verifyAttestation(DOC, 1, OWNER, on());
  assert.equal(r.result, "mismatch");
  assert.equal(r.reviewerListed, true);
  assert.equal((await verifyAttestation(DOC, 2, REVIEWER, on())).result, "mismatch");
});

test("attestation: RPC down is unavailable", async () => {
  assert.equal((await verifyAttestation(DOC, 1, REVIEWER, DOWN)).result, "unavailable");
});

test("attestation: a DoqtriSignoff bound to another registry is refused", async () => {
  fake.signoffRegistry = OTHER_CONTRACT;
  try {
    await assert.rejects(verifyAttestation(DOC, 1, REVIEWER, on()), refused("WRONG_CONTRACT"));
  } finally {
    fake.signoffRegistry = TESTNET.registry;
  }
});

test("attestation: a contract that refuses registry() is refused, not skipped", async () => {
  fake.signoffRegistryError = 1;
  try {
    await assert.rejects(verifyAttestation(DOC, 1, REVIEWER, on()), refused("WRONG_CONTRACT"));
  } finally {
    fake.signoffRegistryError = null;
  }
});

test("attestation: bad version or reviewer is refused", async () => {
  await assert.rejects(verifyAttestation(DOC, 0, REVIEWER, DOWN), refused("BAD_INPUT"));
  await assert.rejects(verifyAttestation(DOC, 1, "alice", DOWN), refused("BAD_INPUT"));
});
