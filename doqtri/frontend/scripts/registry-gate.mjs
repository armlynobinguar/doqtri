/**
 * Week 1 gate for DoqtriSignoff: proves the deployed DoqtriRegistry answers
 * the reads DoqtriSignoff needs, and records the registry's WASM hash.
 *
 *   node scripts/registry-gate.mjs [--doc <id>] [--node <id>] [--expect-wasm <hex>] [--json <path>]
 *
 * Read-only: every contract call is a simulation (simulateTransaction) and
 * the instance is read with getLedgerEntries. Nothing is signed or sent, and
 * no secret is needed.
 *
 * - get_document on a known public document: owner, version, content_hash,
 *   node_count, updated_at.
 * - get_node on one of that document's nodes. A Document holds no node ids,
 *   so the id comes from stellar.expert's list of the contract's storage
 *   keys (as in migrate-registry.mjs), unless --node gives one.
 * - get_document on a random id must fail with DocumentNotFound (#2).
 * - The contract instance entry: its executable WASM hash, plus the latest ledger.
 *   --expect-wasm fails the gate unless the hash equals the one given (the
 *   end-of-sprint check that the registry was not upgraded).
 *
 * Testnet only: the RPC's network must be testnet. REGISTRY_CONTRACT_ID,
 * SOROBAN_RPC_URL and NETWORK_PASSPHRASE override the defaults.
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  Account,
  BASE_FEE,
  Contract,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const CONTRACT_ID = process.env.REGISTRY_CONTRACT_ID || "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ";
const RPC_URL = process.env.SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
const PASSPHRASE = process.env.NETWORK_PASSPHRASE || Networks.TESTNET;
const EXPERT = "https://api.stellar.expert/explorer/testnet";
const KNOWN_DOC = "1ddab12a-1b57-49c6-8a32-558ca51deeec";
// The SDK's read-only source (contract.NULL_ACCOUNT): simulation needs no real account.
const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const DOCUMENT_NOT_FOUND = 2;
const NODE_STATUSES = ["Planned", "Building", "Built", "Verified"];
const TIMEOUT_MS = 15000;

// ---- Pure checks (registry-gate.test.ts) ---------------------------------

const check = (name, ok, detail) => ({ name, ok: Boolean(ok), detail });

/** A G… account or C… contract address. */
export function isAddress(value) {
  return typeof value === "string" && (StrKey.isValidEd25519PublicKey(value) || StrKey.isValidContract(value));
}

/** Checks a get_document value (scValToNative of `Document`). */
export function checkDocument(doc) {
  const d = doc ?? {};
  const hash = d.content_hash;
  return [
    check("document.owner is a G…/C… address", isAddress(d.owner), String(d.owner)),
    check("document.version >= 1", Number.isInteger(d.version) && d.version >= 1, String(d.version)),
    check(
      "document.content_hash is 32 bytes",
      hash instanceof Uint8Array && hash.length === 32,
      hash instanceof Uint8Array ? Buffer.from(hash).toString("hex") : String(hash),
    ),
    check("document.node_count is a u32", Number.isInteger(d.node_count) && d.node_count >= 0, String(d.node_count)),
    check(
      "document.updated_at is a u64 timestamp",
      typeof d.updated_at === "bigint" && d.updated_at > 0n,
      typeof d.updated_at === "bigint" ? new Date(Number(d.updated_at) * 1000).toISOString() : String(d.updated_at),
    ),
  ];
}

/** Checks a get_node value (scValToNative of `NodeRecord`; the status enum arrives as ["Built"]). */
export function checkNode(node) {
  const n = node ?? {};
  const status = Array.isArray(n.status) ? n.status[0] : n.status;
  return [
    check("node.status is a NodeStatus", NODE_STATUSES.includes(status), String(status)),
    check("node.tool is a string", typeof n.tool === "string", JSON.stringify(n.tool)),
    check("node.artifact_ref is a string", typeof n.artifact_ref === "string", JSON.stringify(n.artifact_ref)),
    check("node.updated_at is a u64 timestamp", typeof n.updated_at === "bigint" && n.updated_at > 0n, String(n.updated_at)),
  ];
}

/** True when a simulation error string is this contract error code, e.g. "Error(Contract, #2)". */
export function isContractError(message, code) {
  return new RegExp(`Error\\(Contract, #${code}\\)`).test(String(message));
}

/** The WASM hash (hex) of an `xdr.ContractExecutable`, or null for a built-in (Stellar asset) contract. */
export function wasmHashOf(executable) {
  return executable.switch() === xdr.ContractExecutableType.contractExecutableWasm()
    ? executable.wasmHash().toString("hex")
    : null;
}

// ---- Network reads --------------------------------------------------------

const server = new rpc.Server(RPC_URL, { allowHttp: RPC_URL.startsWith("http://"), timeout: TIMEOUT_MS });
const registry = new Contract(CONTRACT_ID);
// Only the origin is printed: a provider's RPC URL may carry an API key in its path or query.
const RPC_ORIGIN = new URL(RPC_URL).origin;

/** Names the RPC in a transport error, so a failure says which endpoint it came from. */
function viaRpc(promise) {
  return promise.catch((e) => {
    throw new Error(`RPC ${RPC_ORIGIN}: ${e instanceof Error ? e.message : e}`);
  });
}

/** Simulates one call; { value } on success, { error } when the contract or host fails. */
async function simulate(method, ...args) {
  const tx = new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(registry.call(method, ...args.map((a) => nativeToScVal(a, { type: "string" }))))
    .setTimeout(30)
    .build();
  const sim = await viaRpc(server.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) return { error: sim.error };
  return { value: scValToNative(sim.result.retval) };
}

/** One node id of `docId`, from stellar.expert's list of the contract's storage keys. */
async function findNodeId(docId) {
  let url = `${EXPERT}/contract-data/${CONTRACT_ID}?limit=200&order=asc`;
  for (;;) {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`stellar.expert ${res.status} for ${url}`);
    const body = await res.json();
    const records = body._embedded?.records ?? [];
    for (const r of records) {
      try {
        const key = scValToNative(xdr.ScVal.fromXDR(r.key, "base64"));
        if (Array.isArray(key) && key[0] === "Node" && key[1] === docId) return key[2];
      } catch {
        // The instance and other non-vector keys.
      }
    }
    const next = body._links?.next?.href;
    if (records.length < 200 || !next) return null;
    url = `https://api.stellar.expert${next}`;
  }
}

/** The instance entry's executable WASM hash and the ledger it was last changed in. */
async function readInstance() {
  const { entries, latestLedger } = await viaRpc(server.getLedgerEntries(registry.getFootprint()));
  if (!entries.length) throw new Error(`no instance entry for ${CONTRACT_ID}`);
  const wasmHash = wasmHashOf(entries[0].val.contractData().val().instance().executable());
  return { wasmHash, lastModifiedLedger: entries[0].lastModifiedLedgerSeq, latestLedger };
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const docId = opt("--doc") || KNOWN_DOC;
  const jsonPath = opt("--json");
  const expectWasm = opt("--expect-wasm")?.toLowerCase();
  const checks = [];

  // Testnet only: refuse before any contract read if the config or the RPC says otherwise.
  const network = await viaRpc(server.getNetwork());
  if (PASSPHRASE !== Networks.TESTNET || network.passphrase !== PASSPHRASE) {
    throw new Error(`not testnet: configured "${PASSPHRASE}", RPC ${RPC_ORIGIN} serves "${network.passphrase}"`);
  }
  checks.push(check("RPC network is testnet", true, network.passphrase));

  const doc = await simulate("get_document", docId);
  checks.push(check(`get_document(${docId}) succeeds`, !doc.error, doc.error ?? "ok"));
  if (!doc.error) checks.push(...checkDocument(doc.value));

  const skipHint = "(pass --node <id> to skip the lookup)";
  const nodeId =
    opt("--node") ||
    (await findNodeId(docId).catch((e) => {
      throw new Error(`stellar.expert: ${e instanceof Error ? e.message : e} ${skipHint}`);
    }));
  checks.push(check(`a node id of ${docId} is known`, nodeId, nodeId ?? `none found ${skipHint}`));
  let node = {};
  if (nodeId) {
    node = await simulate("get_node", docId, nodeId);
    checks.push(check(`get_node(${docId}, ${nodeId}) succeeds`, !node.error, node.error ?? "ok"));
    if (!node.error) checks.push(...checkNode(node.value));
  }

  const missingId = randomUUID();
  const missing = await simulate("get_document", missingId);
  checks.push(
    check(
      `get_document(${missingId}) fails with DocumentNotFound (#${DOCUMENT_NOT_FOUND})`,
      missing.error && isContractError(missing.error, DOCUMENT_NOT_FOUND),
      missing.error ? missing.error.split("\n")[0] : "unexpectedly succeeded",
    ),
  );

  const instance = await readInstance();
  checks.push(check("instance executable is a WASM hash", instance.wasmHash, instance.wasmHash ?? "not a WASM executable"));
  if (expectWasm) {
    checks.push(check(`wasm hash equals --expect-wasm ${expectWasm}`, instance.wasmHash === expectWasm, instance.wasmHash));
  }
  const latest = await viaRpc(server.getLatestLedger());

  const pass = checks.every((c) => c.ok);
  const report = {
    result: pass ? "PASS" : "FAIL",
    checkedAt: new Date().toISOString(),
    rpcUrl: RPC_ORIGIN,
    networkPassphrase: PASSPHRASE,
    contractId: CONTRACT_ID,
    wasmHash: instance.wasmHash,
    instanceLastModifiedLedger: instance.lastModifiedLedger,
    latestLedger: latest.sequence,
    docId,
    nodeId,
    document: doc.value ?? null,
    node: node.value ?? null,
    checks,
    transactionsSubmitted: 0,
  };

  console.log(`DoqtriRegistry gate: ${report.result}`);
  console.log(`  contract       ${CONTRACT_ID}`);
  console.log(`  rpc            ${RPC_ORIGIN}`);
  console.log(`  wasm hash      ${instance.wasmHash}`);
  console.log(`  instance last modified in ledger ${instance.lastModifiedLedger}; latest ledger ${latest.sequence}`);
  for (const c of checks) console.log(`  ${c.ok ? "PASS" : "FAIL"}  ${c.name}: ${c.detail}`);
  console.log("  no transaction was signed or submitted (simulation and ledger reads only)");

  if (jsonPath) {
    // Buffer.toJSON runs before the replacer, so a byte string arrives as { type: "Buffer", data }.
    const hex = (v) => (v?.type === "Buffer" && Array.isArray(v.data) ? Buffer.from(v.data).toString("hex") : v);
    const json = JSON.stringify(report, (_, v) => (typeof v === "bigint" ? v.toString() : hex(v)), 2);
    writeFileSync(jsonPath, `${json}\n`);
  }
  process.exit(pass ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => {
    console.error(`DoqtriRegistry gate: FAIL (${e instanceof Error ? e.message : e})`);
    process.exit(1);
  });
}
