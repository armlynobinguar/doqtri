// The verifier's hash. Parity with the app's own function
// (doqtri/frontend/lib/stellar/hash.ts) is tested on the app's side, in
// doqtri/frontend/lib/stellar/hash-parity.test.ts, which imports this module.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { sha256Hex } from "../src/hash.ts";

test("standard SHA-256 vectors", () => {
  assert.equal(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("a string hashes as its UTF-8 bytes, with nothing added or normalised", () => {
  for (const text of ["héllo wörld", "é", "﻿bom", "a\r\nb", "🙂 漢字"]) {
    assert.equal(sha256Hex(text), sha256Hex(new TextEncoder().encode(text)), JSON.stringify(text));
  }
  assert.notEqual(sha256Hex("é"), sha256Hex("é"));
  assert.notEqual(sha256Hex("a\nb"), sha256Hex("a\r\nb"));
});

test("real anchored notes hash to their on-chain hashes", () => {
  // Staging note 7f290b08-f512-46bc-80b7-46644fe8a23d, v2 on the testnet registry.
  assert.equal(
    sha256Hex("# Chain Note\n\n## Build the thing\n\nFirst version.\n\nSecond version."),
    "b770a8c46c6ab2ac2e901435aa612ae6347e778aad696d475ff1197d429ff104",
  );
  // doq64-verify-202612031656, v1.
  assert.equal(
    sha256Hex(readFileSync(new URL("fixtures/doq64-fixture.md", import.meta.url))),
    "5daa112a0e8a7caf86c3757ed03f42a15614cded2adae70b1e7c9a4014a97157",
  );
});
