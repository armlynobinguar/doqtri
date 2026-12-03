// validateBundle and schema.json describe the same format.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { BUNDLE_FORMAT, validateBundle } from "../src/bundle.ts";

const schema = JSON.parse(readFileSync(new URL("../schema.json", import.meta.url), "utf8"));

const good = {
  format: BUNDLE_FORMAT,
  doc_id: "7f290b08-f512-46bc-80b7-46644fe8a23d",
  version: 2,
  sha256: "b770a8c46c6ab2ac2e901435aa612ae6347e778aad696d475ff1197d429ff104",
  tx_hash: "25bf1b3470d6f489cd256bab7c98745e244fa0d0cc0764ae3923f404fe8275b6",
  ledger: 6050639,
  network_passphrase: "Test SDF Network ; September 2015",
  registry_contract_id: "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ",
  signoff_contract_id: "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD",
  exported_at: "2026-12-03T09:00:00.000Z",
};

test("schema.json names the same fields, required and optional", () => {
  assert.equal(schema.properties.format.const, BUNDLE_FORMAT);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties).sort(), Object.keys(good).sort());
  assert.deepEqual([...schema.required].sort(), Object.keys(good).filter((k) => k !== "exported_at").sort());
});

test("a well-formed bundle passes, with or without the optional fields' values", () => {
  assert.equal(validateBundle(good).ok, true);
  const { exported_at: _, ...bare } = good;
  assert.equal(validateBundle({ ...bare, tx_hash: null, ledger: null, signoff_contract_id: null }).ok, true);
});

test("each malformed field is named", () => {
  const cases: [string, unknown][] = [
    ["format", "doqtri-bundle/v2"],
    ["doc_id", "has spaces"],
    ["version", 0],
    ["version", 1.5],
    ["sha256", good.sha256.toUpperCase()],
    ["tx_hash", "abc"],
    ["ledger", -1],
    ["network_passphrase", ""],
    ["registry_contract_id", "GATIH76SLMO4USROC7KTUCNMBTBRSTGBVHCMNXLGEZRK4CKEFP5SLM2X"],
    ["signoff_contract_id", 7],
    ["exported_at", 5],
  ];
  for (const [key, value] of cases) {
    const r = validateBundle({ ...good, [key]: value });
    assert.equal(r.ok, false, `${key}=${JSON.stringify(value)} should fail`);
    if (!r.ok) assert.ok(r.errors.some((e) => e.startsWith(`${key}:`)), r.errors.join("; "));
  }
  const missing = validateBundle({ ...good, ledger: undefined });
  assert.equal(missing.ok, false);
  const extra = validateBundle({ ...good, owner: "x" });
  assert.equal(extra.ok, false);
  assert.equal(validateBundle([]).ok, false);
});
