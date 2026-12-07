// The CLI as a user runs it: a child process, JSON on stdout, an exit code.
// RPC answers come from the fake RPC over HTTP, so no network is needed.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { FakeRpc, TESTNET, serve } from "./fake-rpc.ts";

const CLI = new URL("../src/cli.ts", import.meta.url).pathname;
const FILE = new URL("fixtures/doq64-fixture.md", import.meta.url).pathname;
const DOC = "doq64-verify-202612031656";
const SHA = "5daa112a0e8a7caf86c3757ed03f42a15614cded2adae70b1e7c9a4014a97157";
const REVIEWER = "GBQVM6Z4UC4TZ6OSILYA53NCMKAJWFW64MP6W6F5NYCUZP7Z3BVJK4A6";
const STRANGER = "GCTXTWBZULSU6I5MUHRZOP2DQCMI76C2K5MUHLS3MCWJYWNBEWIDI3XE";

const fake = new FakeRpc();
fake.docs.set(DOC, { version: 1, sha256: SHA, owner: REVIEWER });
fake.attestations.push({ docId: DOC, version: 1, reviewer: REVIEWER, noteHash: "00".repeat(32), contentHash: SHA, ledger: 6052909 });
const TX = fake.addTransaction("tx-d909566c.json");

let rpcUrl = "";
let close: () => Promise<void>;
let dir = "";
before(async () => {
  ({ url: rpcUrl, close } = await serve(fake));
  dir = mkdtempSync(join(tmpdir(), "doqtri-verify-cli-"));
});
after(async () => {
  await close();
  rmSync(dir, { recursive: true, force: true });
});

function cli(...args: string[]): Promise<{ code: number; json: any; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { timeout: 30_000 }, (err, stdout, stderr) => {
      const code = err ? ((err as { code?: number }).code ?? -1) : 0;
      let json: unknown;
      try {
        json = JSON.parse(stdout);
      } catch {
        json = { unparsed: stdout };
      }
      resolve({ code, json, stderr });
    });
  });
}

function writeBundle(name: string, overrides: Record<string, unknown> = {}): string {
  const path = join(dir, name);
  writeFileSync(
    path,
    JSON.stringify({
      format: "doqtri-bundle/v1",
      doc_id: DOC,
      version: 1,
      sha256: SHA,
      tx_hash: TX,
      ledger: 6052906,
      network_passphrase: TESTNET.passphrase,
      registry_contract_id: TESTNET.registry,
      signoff_contract_id: TESTNET.signoff,
      ...overrides,
    }),
  );
  return path;
}

const rpc = () => ["--rpc-url", rpcUrl];

test("--help prints usage and exits 0", async () => {
  const r = await cli("--help");
  assert.equal(r.code, 0);
  assert.match(r.stderr, /doqtri-verify file <path> <docId>/);
});

test("file: match exits 0, one changed byte exits 1", async () => {
  const ok = await cli("file", FILE, DOC, ...rpc());
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(ok.json.result, "match");
  const changed = join(dir, "changed.md");
  writeFileSync(changed, "# DOQ-64 verifier fixturE\n");
  const bad = await cli("file", changed, DOC, ...rpc());
  assert.equal(bad.code, 1);
  assert.equal(bad.json.result, "mismatch");
});

test("document: --hash and --version", async () => {
  assert.equal((await cli("document", DOC, "--hash", SHA, "--version", "1", ...rpc())).code, 0);
  assert.equal((await cli("document", DOC, "--version", "2", ...rpc())).code, 1);
  assert.equal((await cli("document", "never-anchored", ...rpc())).code, 1);
});

test("bundle: match exits 0, --file with other bytes exits 1", async () => {
  const path = writeBundle("good.json");
  const ok = await cli("bundle", path, "--file", FILE, ...rpc());
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(ok.json.transaction.result, "match");
  const bad = await cli("bundle", path, "--file", CLI, ...rpc());
  assert.equal(bad.code, 1);
});

test("bundle: a wrong network or contract is refused with exit 2", async () => {
  const net = await cli("bundle", writeBundle("net.json", { network_passphrase: "Public Global Stellar Network ; September 2015" }), ...rpc());
  assert.equal(net.code, 2);
  assert.equal(net.json.error.code, "WRONG_NETWORK");
  const reg = await cli("bundle", writeBundle("reg.json", { registry_contract_id: "CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2" }), ...rpc());
  assert.equal(reg.code, 2);
  assert.equal(reg.json.error.code, "WRONG_CONTRACT");
});

test("attestation: match exits 0, unknown reviewer exits 1", async () => {
  const ok = await cli("attestation", DOC, "1", REVIEWER, ...rpc());
  assert.equal(ok.code, 0, ok.stderr);
  const no = await cli("attestation", DOC, "1", STRANGER, ...rpc());
  assert.equal(no.code, 1);
  assert.equal(no.json.reviewerListed, false);
});

test("unavailable exits 3", async () => {
  const r = await cli("file", FILE, DOC, "--rpc-url", "http://127.0.0.1:1");
  assert.equal(r.code, 3);
  assert.equal(r.json.result, "unavailable");
});

test("usage errors exit 2", async () => {
  assert.equal((await cli()).code, 2);
  assert.equal((await cli("nope")).code, 2);
  assert.equal((await cli("file", FILE)).code, 2);
  assert.equal((await cli("attestation", DOC, "x", REVIEWER)).code, 2);
  assert.equal((await cli("document", DOC, "--hash", "zz")).code, 2);
  assert.equal((await cli("document", DOC, "--bogus")).code, 2);
  assert.equal((await cli("document", DOC, "--network", "mainnet")).json.error.code, "WRONG_NETWORK");
});
