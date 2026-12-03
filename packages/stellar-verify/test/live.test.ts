// Against the real testnet RPC and the deployed contracts. Skipped unless
// DOQTRI_LIVE=1, so CI and offline runs never depend on the network.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { verifyAttestation, verifyBundle, verifyFile } from "../src/index.ts";

const skip = process.env.DOQTRI_LIVE === "1" ? false : "set DOQTRI_LIVE=1 to run against testnet";

// Anchored for DOQ-64 on 2026-12-03: register_document d909566c…7791 (ledger
// 6052906), add_reviewer 7d1a4c29…f7e6, attest d5827f16…ffa4 (ledger 6052909).
const DOC = "doq64-verify-202612031656";
const FILE = new URL("fixtures/doq64-fixture.md", import.meta.url);
const REVIEWER = "GBQVM6Z4UC4TZ6OSILYA53NCMKAJWFW64MP6W6F5NYCUZP7Z3BVJK4A6";
const STRANGER = "GCTXTWBZULSU6I5MUHRZOP2DQCMI76C2K5MUHLS3MCWJYWNBEWIDI3XE";
// A staging note (Doqtri staging app, testnet registry), at v2.
const STAGING_DOC = "7f290b08-f512-46bc-80b7-46644fe8a23d";
const STAGING_V2 = "# Chain Note\n\n## Build the thing\n\nFirst version.\n\nSecond version.";

test("live: the anchored files verify; one changed byte does not", { skip }, async () => {
  const bytes = readFileSync(FILE);
  assert.equal((await verifyFile(bytes, DOC)).result, "match");
  const staging = new TextEncoder().encode(STAGING_V2);
  assert.equal((await verifyFile(staging, STAGING_DOC)).result, "match");
  staging[staging.length - 1] = staging[staging.length - 1]! ^ 0x01;
  assert.equal((await verifyFile(staging, STAGING_DOC)).result, "mismatch");
});

test("live: an older version's bundle verifies on its transaction while RPC keeps it", { skip }, async () => {
  const r = await verifyBundle({
    format: "doqtri-bundle/v1",
    doc_id: STAGING_DOC,
    version: 1,
    sha256: "a17527cfccf86ee911965e2093276912a26ea947fe9796c08ffb3a04bf55b652",
    tx_hash: "4fb8c0a7b973f96f76a4869430e7fdfe65ac15eea67f1285953d26d4e3cfc421",
    ledger: 6050636,
    network_passphrase: "Test SDF Network ; September 2015",
    registry_contract_id: "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ",
    signoff_contract_id: null,
  });
  // After about 2026-12-10 the transaction leaves the RPC's 7-day window.
  assert.ok(r.result === "match" || r.result === "unavailable", r.reasons.join("; "));
  if (r.result === "unavailable") assert.match(r.reasons.join(" "), /retention/);
});

test("live: the attestation verifies; an unknown reviewer does not", { skip }, async () => {
  const r = await verifyAttestation(DOC, 1, REVIEWER);
  assert.equal(r.result, "match", r.reasons.join("; "));
  assert.equal(r.attestation?.contentHash, "5daa112a0e8a7caf86c3757ed03f42a15614cded2adae70b1e7c9a4014a97157");
  const no = await verifyAttestation(DOC, 1, STRANGER);
  assert.equal(no.result, "mismatch");
  assert.equal(no.reviewerListed, false);
});
