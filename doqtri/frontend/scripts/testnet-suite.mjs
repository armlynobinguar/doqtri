/**
 * Scripted end-to-end suite on Stellar testnet (WP-4.8, DOQ-68). See docs/sprint-2/e2e.md.
 *
 *   npm run testnet-suite
 *
 * One run, in order:
 *  a. creates its own throwaway accounts and funds them with Friendbot;
 *  b. signs two of them in through SEP-10 on staging;
 *  c. anchors generated markdown files on the DoqtriRegistry as their owners;
 *  d. names and removes reviewers on DoqtriSignoff, and has reviewers attest;
 *  e. sends every call DoqtriSignoff refuses, and records the failed transaction;
 *  f. runs the keeper CLI over its own entries from a throwaway operator account;
 *  g. checks the results with the published verifier;
 *  h. writes the evidence: docs/sprint-2/evidence/e2e-<run id>.json, .md and e2e-<run id>/.
 *
 * Testnet only: it stops unless the RPC and staging both serve testnet. Every
 * key it signs with is generated here and kept in scripts/.testnet-suite-keys.json
 * (gitignored), so a later run reuses the accounts. It calls no admin or
 * upgrade function. Document ids carry the run id, so runs never collide.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  StellarToml,
  Transaction,
  TransactionBuilder,
  WebAuth,
  contract,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
// The contracts' specs, kept equal to lib/bindings by packages/stellar-verify/test/spec.test.ts.
// Plain Node cannot load lib/bindings itself (its classes use TypeScript parameter properties).
import { REGISTRY_SPEC, SIGNOFF_SPEC } from "../../../packages/stellar-verify/src/spec.ts";
import { buildExportBundle, exportBundleFilename } from "../lib/stellar/export-bundle.ts";
import { sha256Hex } from "../lib/stellar/hash.ts";
import { wasmHashOf } from "./registry-gate.mjs";

const REGISTRY = "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ";
const SIGNOFF = "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD";
const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON = "https://horizon-testnet.stellar.org";
const FRIENDBOT = "https://friendbot.stellar.org";
const STAGING_HOST = "staging.doqtri.xyz";
const VERIFIER = "@usedoqtri/stellar-verify@0.1.0";
const EXPLORER = "https://stellar.expert/explorer/testnet";
// signoff/src/lib.rs
const MAX_REVIEWERS = 20;
const MAX_ATTESTATIONS_PER_VERSION = 50;

/** TTL-extension transactions on record before this suite existed, who signed them, and where each is shown. */
export const ON_RECORD = [
  { date: "2026-12-03", count: 1, by: "a Friendbot-funded throwaway account made for that keeper run", doqtriAccount: false, source: "docs/sprint-2/keeper.md" },
  { date: "2026-12-07", count: 57, by: "Doqtri's own deployer account, in one keeper run", doqtriAccount: true, source: "docs/sprint-2/evidence/keeper-extend-2026-12-07.md" },
];

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const KEYS_FILE = fileURLToPath(new URL(".testnet-suite-keys.json", import.meta.url));
const KEEPER = "keeper/bin/doqtri-keeper.mjs";

// ---- Pure parts (testnet-suite.test.ts) -----------------------------------

/** "Error(Contract, #6)" or "Error(Auth, InvalidAction)" out of a simulation error; else its first line. */
export function errorIn(text) {
  return String(text).match(/Error\([^)]*\)/)?.[0] ?? String(text).split("\n")[0];
}

/** The same text for the error a failed transaction's diagnostic events carry. */
export function hostError(diagnosticEvents = []) {
  for (const e of diagnosticEvents) {
    const topics = e.event().body().v0().topics();
    if (topics[0]?.switch().name !== "scvSymbol" || topics[0].sym().toString() !== "host_fn_failed") continue;
    const err = topics[1].error();
    return err.switch().name === "sceContract"
      ? `Error(Contract, #${err.contractCode()})`
      : `Error(${err.switch().name.slice(3)}, ${err.code().name.slice(4)})`;
  }
  return null;
}

/**
 * The footprint and resources of a call that worked (`twin`), pointed at
 * another document and version. RPC prepares no transaction whose simulation
 * fails, so a call the contract refuses is sent with these. Instructions and
 * fee are tripled: the refused call may read a longer list than the twin did.
 */
export function retarget(twin, docId, version) {
  const swap = (key) => {
    if (key.switch().name !== "contractData" || key.contractData().key().switch().name !== "scvVec") return key;
    const data = key.contractData();
    const parts = data.key().vec().map((v) => {
      if (v.switch().name === "scvString" && v.str().toString() === twin.docId) return xdr.ScVal.scvString(docId);
      if (v.switch().name === "scvU32" && version !== undefined) return xdr.ScVal.scvU32(version);
      return v;
    });
    return xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({ contract: data.contract(), key: xdr.ScVal.scvVec(parts), durability: data.durability() }),
    );
  };
  const builder = new SorobanDataBuilder(twin.data.toXDR());
  const used = twin.data.resources();
  return builder
    .setReadOnly(builder.getReadOnly().map(swap))
    .setReadWrite(builder.getReadWrite().map(swap))
    .setResources(used.instructions() * 3, used.diskReadBytes(), used.writeBytes())
    .setResourceFee(twin.fee * 3)
    .build();
}

/** A DoqtriSignoff storage key (`Reviewers(doc)` or `Attestations(doc, version)`) as a keeper `--keys` line. */
export function signoffKeyLine(variant, docId, version) {
  const parts = [xdr.ScVal.scvSymbol(variant), xdr.ScVal.scvString(docId)];
  if (version) parts.push(xdr.ScVal.scvU32(version));
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(SIGNOFF).toScAddress(),
      key: xdr.ScVal.scvVec(parts),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
  return `xdr:${key.toXDR("base64")}`;
}

/** The run against each target. Only transactions Horizon shows as successful are counted. */
export function targets(e) {
  const ok = e.transactions.filter((t) => t.successful === true);
  const count = (kind) => ok.filter((t) => t.kind === kind).length;
  const refused = e.transactions.filter((t) => t.expected === "failed" && t.successful === false).length;
  const extended = count("keeper extend");
  const throwaway = ON_RECORD.filter((r) => !r.doqtriAccount);
  const sum = (rows) => rows.reduce((n, r) => n + r.count, 0);
  // Links are written for the evidence file, which sits in docs/sprint-2/evidence/.
  const sources = (rows) => rows.map((r) => `${r.count} on ${r.date} by ${r.by} ([${r.source.split("/").pop()}](${r.source.replace("docs/sprint-2/evidence/", "").replace("docs/sprint-2/", "../")}))`).join("; ");
  const verified = e.verifications.filter((v) => v.result === v.expected).length;
  const shown = e.refusals.filter((r) => r.onChainStatus === "FAILED" && r.onChainError === r.expectedError).length;
  const row = (target, needed, total, note, got = total) => ({ target, needed, got, met: total >= needed, note });
  return [
    row("Testnet transactions from the suite", 120, ok.length, `successful ones only; ${refused} more failed on purpose (the refusals) and are not counted`),
    row("Attestations", 20, count("attest"), "successful attest transactions"),
    row("Reviewer assignments", 10, count("add_reviewer"), "successful add_reviewer transactions"),
    row("Reviewer removals", 1, count("remove_reviewer"), "successful remove_reviewer transactions"),
    row(
      "TTL-extension transactions",
      20,
      extended + sum(ON_RECORD),
      `this run's own first, then those on record before it: ${sources(ON_RECORD)}`,
      `${extended} + ${sum(ON_RECORD)} on record`,
    ),
    row(
      "TTL extensions signed by a throwaway account that is not Doqtri's deployer",
      1,
      extended + sum(throwaway),
      `this run's are signed by its keeper operator: Friendbot-funded, key generated by the suite, not the deployer, not an admin of either contract, owner of no document. On record: ${sources(throwaway)}`,
      `${extended} + ${sum(throwaway)} on record`,
    ),
    row("Verifications", 10, verified, `${e.verifications.length} run; counted when the result is the expected one`),
    row("Refusals shown by a failed transaction", 5, shown, `${e.refusals.length} tried; counted when the on-chain error is the expected one`),
  ];
}

const txLink = (hash) => `[\`${hash}\`](${EXPLORER}/tx/${hash})`;
const xlm = (stroops) => (stroops / 1e7).toFixed(4);
const table = (head, rows) =>
  [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

/** The readable evidence file. */
export function markdown(e) {
  const t = e.transactions;
  const ok = t.filter((x) => x.successful === true);
  const all = (kind) => ok.filter((x) => x.kind === kind).length;
  const onCap = (kind) => ok.filter((x) => x.kind === kind && /-cap( |$)/.test(x.detail)).length;
  const out = [
    `# Testnet end-to-end suite, run ${e.runId} (WP-4.8, DOQ-68)`,
    "",
    `One run of \`npm run testnet-suite\` (in \`doqtri/frontend\`), from ${e.startedAt} to ${e.finishedAt} UTC. What the suite does and how to run it again: [../e2e.md](../e2e.md). The same data as JSON: [e2e-${e.runId}.json](e2e-${e.runId}.json). The files it anchored, its bundles and the keeper's reports: [e2e-${e.runId}/](e2e-${e.runId}/).`,
    "",
    e.complete
      ? "**Result: complete.** Every step ran, every target was met, and every transaction ended as expected."
      : `**Result: not complete.** ${e.error ?? "A target was missed or a transaction did not end as expected; see below."}`,
    "",
    "## Targets",
    "",
    table(["Target", "Needed", "Got", "Result", "How it is counted"], e.targets.map((r) => [r.target, r.needed, r.got, r.met ? "met" : "SHORT", r.note])),
    "",
    `What the totals are made of: ${onCap("attest")} of the ${all("attest")} attestations and ${onCap("add_reviewer")} of the ${all("add_reviewer")} assignments are on one document, the one whose id ends in \`-cap\`. It exists to reach the contract's two caps, and ${onCap("remove_reviewer")} of its reviewers were removed right after they signed, to make room for the next round. The other documents have ${all("attest") - onCap("attest")} attestations and ${all("add_reviewer") - onCap("add_reviewer")} assignments. The transaction total includes the ${ok.filter((x) => x.kind.startsWith("keeper ")).length} the keeper sent.`,
    "",
    `Fees charged for this run's ${t.filter((x) => x.feeCharged !== undefined).length} transactions: ${xlm(e.feesChargedStroops)} XLM (the sum of Horizon's \`fee_charged\`). The transactions that created the accounts are listed under Accounts and are not counted anywhere: Friendbot signs them, not the suite.`,
    "",
    "## Network and contracts",
    "",
    table(
      ["", ""],
      [
        ["Network", `Stellar testnet (\`${e.network.passphrase}\`)`],
        ["RPC", `\`${e.network.rpc}\``],
        ["Horizon", `\`${e.network.horizon}\``],
        ["DoqtriRegistry", `\`${e.network.registry}\``],
        ["DoqtriSignoff", `\`${e.network.signoff}\``],
        ["Registry WASM hash before the run", `\`${e.network.registryWasmBefore}\``],
        ["Registry WASM hash after the run", `\`${e.network.registryWasmAfter}\``],
        ["Verifier", e.verifier ? `\`${e.verifier.package}\` from \`${e.verifier.resolved}\`, integrity \`${e.verifier.integrity}\`` : "not installed"],
      ],
    ),
    "",
    "## Accounts",
    "",
    `${e.accounts.length} throwaway accounts. The suite generated their keys and asked Friendbot to create them: ${e.accounts.filter((a) => a.fundedInThisRun).length} in this run, the rest in an earlier run. Who created each account, when, and in which transaction is Horizon's record of the account's first operation.`,
    "",
    table(
      ["Role", "Account", "Created by", "Created (UTC)", "Creating transaction"],
      e.accounts.map((a) => [a.role, `\`${a.account}\``, a.createdBy ? `\`${a.createdBy}\`` : "not found", a.createdAt ?? "", a.createdTx ? txLink(a.createdTx) : ""]),
    ),
    "",
    "## SEP-10 sign-ins on staging",
    "",
    "The challenge is checked against the signing key in staging's stellar.toml, signed with the account's key and posted back. The token is then traded for a session at `/api/auth/wallet/session`. No token or cookie is kept.",
    "",
    table(
      ["Role", "Account", "Endpoint", "Challenge", "Token", "Token issuer", "Token subject is the account", "Session", "Session address is the account"],
      e.signIns.map((s) => [s.role, `\`${s.account}\``, s.endpoint, s.challengeStatus, s.tokenStatus, s.tokenIssuer, s.tokenSubjectIsAccount, s.sessionStatus, s.sessionAddressIsAccount]),
    ),
    "",
    "## Documents",
    "",
    table(
      ["Document", "Owner", "Version", "File", "SHA-256", "Transaction"],
      e.documents.flatMap((d) => d.versions.map((v) => [`\`${d.docId}\``, d.owner, v.version, `[${v.file.split("/").pop()}](${v.file.replace("docs/sprint-2/evidence/", "")})`, `\`${v.sha256}\``, txLink(v.tx)])),
    ),
    "",
    "## Refusals",
    "",
    "Each refused call was simulated first, with the signer's authorization attached, and the simulation gave the error below. RPC prepares no transaction whose simulation fails, so the suite then sent the same call with the footprint of the last successful call to that function, pointed at this document and version. The network included each one, charged its fee and recorded it as failed. The on-chain error is the `host_fn_failed` diagnostic event RPC returns for the transaction. RPC keeps those events for about 7 days; Horizon and stellar.expert keep the failed transaction itself.",
    "",
    table(
      ["#", "Refusal", "Call", "Signed by", "Expected", "Simulation", "On chain", "On-chain error", "Transaction"],
      e.refusals.map((r, i) => [i + 1, r.name, `\`${r.call}\``, r.role, `${r.expectedError} ${r.errorName}`, r.simulationError, r.onChainStatus, r.onChainError ?? "none read", txLink(r.hash)]),
    ),
    "",
    "## Keeper",
    "",
    `The operator is \`${e.accounts.find((a) => a.role === "keeper-operator")?.account}\`, a throwaway account: Friendbot created it and the suite generated its key. It is not Doqtri's deployer, not an admin of either contract, and owns no document. Commands are run from the repository root. The operator secret is passed in \`KEEPER_SECRET\`; the RPC and the network passphrase are on the command line.`,
    "",
    ...e.keeper.flatMap((k) => [
      `**${k.step}.** ${k.note}`,
      "",
      "```sh",
      k.command,
      "```",
      "",
      `Exit code ${k.exitCode}, ledger ${k.latestLedger}. ${Object.entries(k.counts).map(([name, n]) => `${name} ${n}`).join(", ")}. Report: [${k.report.split("/").pop()}](${k.report.replace("docs/sprint-2/evidence/", "")}).`,
      ...k.transactions.map((h) => `- ${txLink(h)}`),
      "",
    ]),
    "## Verifications",
    "",
    `Run with the published \`${VERIFIER}\`, installed from npm into an empty directory, against \`${e.network.rpc}\`. Paths are relative to the repository root. Exit codes: 0 match, 1 mismatch, 3 unavailable.`,
    "",
    table(
      ["#", "Check", "Command", "Expected", "Result", "Exit", "Reason"],
      e.verifications.map((v, i) => [i + 1, v.what, `\`${v.command}\``, v.expected, v.result === v.expected ? v.result : `**${v.result}**`, v.exitCode, v.reasons.join("; ")]),
    ),
    "",
    "## Transactions",
    "",
    `${t.length} transactions, in the order the suite sent them. Ledger, time, result and fee charged are Horizon's (\`/transactions/<hash>\`). "failed" in the Expected column marks a refusal sent on purpose. A transaction is listed from the moment it is signed, so one Horizon does not know ("not found") never reached a ledger.`,
    "",
    table(
      ["#", "Kind", "What", "Signed by", "Account", "Ledger", "Time (UTC)", "Expected", "Horizon", "Fee charged (XLM)", "Hash"],
      t.map((x, i) => [
        i + 1,
        x.kind,
        x.detail,
        x.role,
        `\`${x.account}\``,
        x.ledger ?? "",
        x.time ?? "",
        x.expected,
        x.successful === undefined ? "not found" : x.successful ? "success" : "failed",
        x.feeCharged === undefined ? "" : xlm(x.feeCharged),
        txLink(x.hash),
      ]),
    ),
    "",
  ];
  return out.join("\n");
}

// ---- The run --------------------------------------------------------------

const server = new rpc.Server(RPC_URL, { timeout: 30000 });
const specs = { [REGISTRY]: new contract.Spec(REGISTRY_SPEC), [SIGNOFF]: new contract.Spec(SIGNOFF_SPEC) };
const errorNames = Object.fromEntries(specs[SIGNOFF].errorCases().map((c) => [`Error(Contract, #${c.value()})`, c.name().toString()]));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (msg) => console.log(msg);
const rel = (path) => path.slice(ROOT.length);

const startedAt = new Date().toISOString();
const runId = startedAt.replace(/[-:]/g, "").slice(0, 15);
// Named by run id: a later run that stops halfway leaves an earlier run's record as it was.
const DIR = join(ROOT, "docs/sprint-2/evidence", `e2e-${runId}`);
const evidence = {
  suite: "doqtri testnet end-to-end suite (WP-4.8, DOQ-68)",
  runId,
  startedAt,
  finishedAt: null,
  complete: false,
  error: null,
  network: { passphrase: Networks.TESTNET, rpc: RPC_URL, horizon: HORIZON, registry: REGISTRY, signoff: SIGNOFF, registryWasmBefore: null, registryWasmAfter: null },
  verifier: null,
  accounts: [],
  signIns: [],
  documents: [],
  refusals: [],
  keeper: [],
  verifications: [],
  transactions: [],
  targets: [],
  feesChargedStroops: 0,
};

const sequences = new Map(); // account -> its sequence number, tracked here: an RPC node a ledger behind would give a stale one
const twins = {}; // method -> the last successful simulation of it

function loadActors() {
  const fresh = (n) => Array.from({ length: n }, () => Keypair.random().secret());
  if (!existsSync(KEYS_FILE)) {
    const keys = { owners: fresh(3), reviewers: fresh(MAX_ATTESTATIONS_PER_VERSION + 1), stranger: fresh(1)[0], keeper: fresh(1)[0] };
    writeFileSync(KEYS_FILE, `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600 });
  }
  const keys = JSON.parse(readFileSync(KEYS_FILE, "utf8"));
  const actor = (role, secret) => {
    const kp = Keypair.fromSecret(secret);
    return { role, kp, pub: kp.publicKey() };
  };
  return {
    owners: keys.owners.map((s, i) => actor(`owner-${i + 1}`, s)),
    reviewers: keys.reviewers.map((s, i) => actor(`reviewer-${String(i + 1).padStart(2, "0")}`, s)),
    stranger: actor("stranger", keys.stranger),
    keeper: actor("keeper-operator", keys.keeper),
  };
}

/** Has Friendbot create the account unless it exists; true when it did. */
async function fund(actor) {
  const load = async () => sequences.set(actor.pub, (await server.getAccount(actor.pub)).sequenceNumber());
  try {
    await load();
    return false;
  } catch {
    const res = await fetch(`${FRIENDBOT}/?addr=${actor.pub}`, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`Friendbot refused ${actor.role} (${actor.pub}): HTTP ${res.status}`);
    for (let i = 0; ; i++) {
      try {
        await load();
        return true;
      } catch (e) {
        if (i === 5) throw e;
        await sleep(3000);
      }
    }
  }
}

/** Retries a network call that threw: one dropped connection must not end a 25-minute run. */
async function net(call) {
  for (let i = 0; ; i++) {
    try {
      return await call();
    } catch (e) {
      if (i === 4) throw e;
      await sleep(3000);
    }
  }
}

function build(actor, operation, sorobanData) {
  const builder = new TransactionBuilder(new Account(actor.pub, sequences.get(actor.pub)), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(operation)
    .setTimeout(300);
  if (sorobanData) builder.setSorobanData(sorobanData);
  return builder.build();
}

/** Simulates until the outcome is the expected one: an RPC node a ledger behind answers from stale state. */
async function simulate(tx, expectedError = null) {
  let got;
  for (let i = 0; i < 4; i++) {
    const sim = await net(() => server.simulateTransaction(tx));
    got = rpc.Api.isSimulationError(sim) ? errorIn(sim.error) : null;
    if (got === expectedError) return sim;
    await sleep(5000);
  }
  throw new Error(`simulation gave ${got ?? "no error"}, expected ${expectedError ?? "no error"}`);
}

/** Signs, sends and waits for the ledger. Returns RPC's getTransaction answer, SUCCESS or FAILED. */
async function send(tx, actor, kind, detail, expected) {
  tx.sign(actor.kp);
  const hash = tx.hash().toString("hex");
  // Recorded before it is sent: if an answer is lost, finish() still asks Horizon whether it reached a ledger.
  evidence.transactions.push({ kind, detail, role: actor.role, account: actor.pub, hash, expected });
  let sent = await net(() => server.sendTransaction(tx));
  for (let i = 0; sent.status === "TRY_AGAIN_LATER" && i < 5; i++) {
    await sleep(3000);
    sent = await net(() => server.sendTransaction(tx));
  }
  // DUPLICATE: an earlier attempt, whose answer was lost, already delivered it.
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") throw new Error(`${kind} (${detail}): send ${sent.status} ${sent.errorResult?.result().switch().name ?? ""}`);
  const res = await net(() => server.pollTransaction(hash, { attempts: 90, sleepStrategy: () => 1000 }));
  if (res.status === rpc.Api.GetTransactionStatus.NOT_FOUND) throw new Error(`${kind} (${detail}): unconfirmed, check ${hash}`);
  sequences.set(actor.pub, (BigInt(sequences.get(actor.pub)) + 1n).toString());
  log(`${String(evidence.transactions.length).padStart(3)}  ${res.status.padEnd(7)}  ${kind}  ${detail}  ${actor.role}  ${hash}`);
  return res;
}

/** A contract call that must succeed, signed and paid by `actor`. */
async function invoke(actor, contractId, method, args, detail) {
  const tx = build(actor, new Contract(contractId).call(method, ...specs[contractId].funcArgsToScVals(method, args)));
  const sim = await simulate(tx);
  twins[method] = { data: sim.transactionData.build(), fee: Number(sim.minResourceFee), docId: args.doc_id };
  const res = await send(rpc.assembleTransaction(tx, sim).build(), actor, method, detail, "success");
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`${method} (${detail}): transaction ${res.status}, ${res.txHash}`);
  return res;
}

/** A DoqtriSignoff call the contract must refuse: simulated, then sent anyway so the refusal is a failed transaction. */
async function refuse(name, actor, method, args, expectedError, call) {
  const scArgs = specs[SIGNOFF].funcArgsToScVals(method, args);
  // The signer's own authorization, spelled out: with it attached, simulation enforces auth instead of recording what would be needed.
  const invocation = new xdr.InvokeContractArgs({ contractAddress: new Address(SIGNOFF).toScAddress(), functionName: method, args: scArgs });
  const auth = [
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invocation),
        subInvocations: [],
      }),
    }),
  ];
  const operation = Operation.invokeContractFunction({ contract: SIGNOFF, function: method, args: scArgs, auth });
  const sim = await simulate(build(actor, operation), expectedError);
  const res = await send(build(actor, operation, retarget(twins[method], args.doc_id, args.version)), actor, `refused ${method}`, name, "failed");
  const refusal = {
    name,
    call,
    role: actor.role,
    account: actor.pub,
    expectedError,
    errorName: errorNames[expectedError] ?? "(the required signer did not authorize the call)",
    simulationError: errorIn(sim.error),
    hash: res.txHash,
    onChainStatus: res.status,
    onChainError: hostError(res.diagnosticEventsXdr),
  };
  evidence.refusals.push(refusal);
  if (refusal.onChainStatus !== "FAILED" || refusal.onChainError !== expectedError) {
    throw new Error(`refusal "${name}": expected a failed transaction with ${expectedError}, got ${res.status} ${refusal.onChainError} (${res.txHash})`);
  }
}

/** SEP-10 on staging, then the session exchange the app does with the token. Nothing secret is returned. */
async function signIn(actor) {
  const toml = await StellarToml.Resolver.resolve(STAGING_HOST);
  const endpoint = toml.WEB_AUTH_ENDPOINT ?? "";
  if (toml.NETWORK_PASSPHRASE !== Networks.TESTNET) throw new Error(`staging's stellar.toml is not for testnet: "${toml.NETWORK_PASSPHRASE}"`);
  if (new URL(endpoint).host !== STAGING_HOST) throw new Error(`staging's WEB_AUTH_ENDPOINT is on another host: ${endpoint}`);
  const json = { "Content-Type": "application/json" };
  const signal = () => AbortSignal.timeout(30000);

  const challenge = await fetch(`${endpoint}?account=${actor.pub}`, { signal: signal() });
  if (!challenge.ok) throw new Error(`SEP-10 challenge for ${actor.role}: HTTP ${challenge.status}`);
  const cookie = challenge.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const { transaction, network_passphrase: passphrase } = await challenge.json();
  if (passphrase !== Networks.TESTNET) throw new Error(`SEP-10 challenge is not for testnet: "${passphrase}"`);
  // Throws unless staging's published key signed it, for this host and network.
  WebAuth.readChallengeTx(transaction, toml.SIGNING_KEY, Networks.TESTNET, STAGING_HOST, STAGING_HOST);
  const signed = new Transaction(transaction, Networks.TESTNET);
  signed.sign(actor.kp);

  const answer = await fetch(endpoint, { method: "POST", headers: json, body: JSON.stringify({ transaction: signed.toXDR() }), signal: signal() });
  if (!answer.ok) throw new Error(`SEP-10 token for ${actor.role}: HTTP ${answer.status}`);
  const { token } = await answer.json();
  const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));

  const session = await fetch(new URL("/api/auth/wallet/session", endpoint), {
    method: "POST",
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({ token }),
    signal: signal(),
  });
  const opened = session.ok ? await session.json() : {};
  const result = {
    role: actor.role,
    account: actor.pub,
    endpoint,
    serverSigningKey: toml.SIGNING_KEY,
    challengeStatus: challenge.status,
    tokenStatus: answer.status,
    tokenIssuer: claims.iss,
    tokenSubjectIsAccount: claims.sub === actor.pub,
    sessionStatus: session.status,
    sessionAddressIsAccount: opened.address === actor.pub,
  };
  evidence.signIns.push(result);
  log(`sign-in  ${actor.role}  challenge ${result.challengeStatus}  token ${result.tokenStatus}  session ${result.sessionStatus}`);
  if (!result.tokenSubjectIsAccount || !result.sessionAddressIsAccount || typeof opened.access_token !== "string") {
    throw new Error(`SEP-10 sign-in for ${actor.role} did not open a session: HTTP ${session.status}`);
  }
}

async function registryWasmHash() {
  const { entries } = await net(() => server.getLedgerEntries(new Contract(REGISTRY).getFootprint()));
  return wasmHashOf(entries[0].val.contractData().val().instance().executable());
}

/** Runs the keeper CLI from the repository root and records its report. */
function keeper(step, note, args, operator) {
  const report = `${rel(DIR)}/keeper-${step.replaceAll(" ", "-")}.json`;
  // The network is given as flags: they win over KEEPER_RPC_URL and KEEPER_NETWORK_PASSPHRASE in the caller's environment.
  const argv = [KEEPER, ...args, "--rpc", RPC_URL, "--network-passphrase", Networks.TESTNET, "--json", report];
  const run = spawnSync(process.execPath, argv, { cwd: ROOT, encoding: "utf8", env: { ...process.env, KEEPER_SECRET: operator.kp.secret() } });
  if (!existsSync(join(ROOT, report))) throw new Error(`keeper ${step} wrote no report (exit ${run.status}): ${run.stderr.trim().split("\n").pop()}`);
  const r = JSON.parse(readFileSync(join(ROOT, report), "utf8"));
  for (const t of r.transactions) {
    evidence.transactions.push({ kind: `keeper ${r.command}`, detail: t.entries === 1 ? "1 entry" : `${t.entries} entries`, role: operator.role, account: operator.pub, hash: t.hash, expected: "success" });
  }
  evidence.keeper.push({
    step,
    note,
    command: `node ${argv.map((a) => (/[ :]/.test(a) ? `"${a}"` : a)).join(" ")}`,
    exitCode: run.status,
    report,
    latestLedger: r.latestLedger,
    counts: r.counts,
    transactions: r.transactions.map((t) => t.hash),
  });
  log(`keeper  ${step}  exit ${run.status}  ${JSON.stringify(r.counts)}`);
  if (run.status !== 0) throw new Error(`keeper ${step} exited ${run.status}: ${run.stderr.trim().split("\n").pop()}`);
  return r;
}

async function run() {
  const network = await server.getNetwork();
  if (network.passphrase !== Networks.TESTNET) throw new Error(`not testnet: ${RPC_URL} serves "${network.passphrase}"`);
  if (!existsSync(join(ROOT, "keeper/node_modules"))) throw new Error("the keeper's dependencies are missing: run `npm install` in keeper/");
  mkdirSync(DIR, { recursive: true });
  evidence.network.registryWasmBefore = await registryWasmHash();

  // a. Accounts.
  const { owners, reviewers, stranger, keeper: operator } = loadActors();
  const everyone = [...owners, ...reviewers, stranger, operator];
  for (const actor of everyone) {
    const fundedInThisRun = await fund(actor);
    evidence.accounts.push({ role: actor.role, account: actor.pub, fundedInThisRun });
    if (fundedInThisRun) log(`funded  ${actor.role}  ${actor.pub}`);
  }

  // b. SEP-10 on staging: one owner, one reviewer.
  await signIn(owners[0]);
  await signIn(reviewers[0]);

  // c. Anchoring.
  const docs = {};
  for (const [name, owner] of [["a", owners[0]], ["b", owners[0]], ["c", owners[1]], ["d", owners[1]], ["e", owners[2]], ["cap", owners[2]]]) {
    docs[name] = { name, id: `doq68-${runId}-${name}`, owner, versions: [] };
  }
  const anchor = async (doc) => {
    const version = doc.versions.length + 1;
    const text = [
      `# Doqtri testnet suite: document ${doc.name}, version ${version}`,
      "",
      `Run ${runId} (WP-4.8, DOQ-68). Document id \`${doc.id}\`, owner \`${doc.owner.pub}\`.`,
      "",
      `These bytes are version ${version}. Their SHA-256 is what the owner anchored on the DoqtriRegistry.`,
      "",
    ].join("\n");
    const file = join(DIR, `${doc.id}-v${version}.md`);
    writeFileSync(file, text);
    const sha256 = await sha256Hex(text);
    const hash = Buffer.from(sha256, "hex");
    const res =
      version === 1
        ? await invoke(doc.owner, REGISTRY, "register_document", { owner: doc.owner.pub, doc_id: doc.id, content_hash: hash }, `${doc.id} v1`)
        : await invoke(doc.owner, REGISTRY, "update_document", { doc_id: doc.id, new_hash: hash }, `${doc.id} v${version}`);
    if (scValToNative(res.returnValue) !== version) throw new Error(`${doc.id}: the registry answered version ${scValToNative(res.returnValue)}, expected ${version}`);
    doc.versions.push({ version, file: rel(file), sha256, tx: res.txHash, ledger: res.ledger });
  };
  for (const doc of Object.values(docs)) await anchor(doc);
  for (const name of ["a", "a", "b", "d"]) await anchor(docs[name]);
  evidence.documents = Object.values(docs).map((d) => ({ docId: d.id, owner: d.owner.role, versions: d.versions }));

  // d. Sign-off.
  const [r1, r2, r3, r4, r5] = reviewers;
  const note = async (doc, version, reviewer) => Buffer.from(await sha256Hex(`${reviewer.role} accepts ${doc.id} v${version}`), "hex");
  const add = (doc, r) => invoke(doc.owner, SIGNOFF, "add_reviewer", { doc_id: doc.id, reviewer: r.pub }, `${r.role} on ${doc.id}`);
  const remove = (doc, r) => invoke(doc.owner, SIGNOFF, "remove_reviewer", { doc_id: doc.id, reviewer: r.pub }, `${r.role} from ${doc.id}`);
  const attestArgs = async (doc, version, r) => ({ doc_id: doc.id, version, reviewer: r.pub, note_hash: await note(doc, version, r) });
  const attest = async (doc, version, r) => invoke(r, SIGNOFF, "attest", await attestArgs(doc, version, r), `${doc.id} v${version}`);
  const attested = []; // [doc, version, reviewer], for the keeper's keys and the verifier

  // 12 assignments and 20 attestations here, so neither minimum rests on the cap document further down.
  // Left out on purpose, for the refusals: reviewer-02 on a v2, and reviewer-05 on c.
  const plan = [
    [docs.a, [r1, r2, r3], [[1, r1], [1, r2], [1, r3], [2, r1], [2, r3], [3, r1], [3, r2], [3, r3]], []],
    [docs.b, [r1, r2], [[1, r1], [1, r2], [2, r1], [2, r2]], []],
    [docs.c, [r3, r4, r5], [[1, r3], [1, r4]], [r5, r4]],
    [docs.d, [r4, r5], [[1, r4], [1, r5], [2, r4], [2, r5]], []],
    [docs.e, [r1, r5], [[1, r1], [1, r5]], []],
  ];
  for (const [doc, named, signs, removed] of plan) {
    for (const r of named) await add(doc, r);
    for (const [version, r] of signs) {
      await attest(doc, version, r);
      attested.push([doc, version, r]);
    }
    for (const r of removed) await remove(doc, r);
  }

  // e. Refusals. Each needs a successful call to the same function before it (the twin), so they come after d.
  const sig = (method, doc, parts) => `${method}(${[doc.id ?? doc, ...parts].join(", ")})`;
  const AUTH = "Error(Auth, InvalidAction)";
  const code = (n) => `Error(Contract, #${n})`;
  const { a, c, cap } = docs;
  const missing = `doq68-${runId}-never-anchored`;
  await refuse("a non-owner assigns a reviewer", stranger, "add_reviewer", { doc_id: a.id, reviewer: stranger.pub }, AUTH, sig("add_reviewer", a, ["stranger"]));
  await refuse("a non-owner removes a reviewer", stranger, "remove_reviewer", { doc_id: a.id, reviewer: r2.pub }, AUTH, sig("remove_reviewer", a, [r2.role]));
  await refuse("someone else attests in a listed reviewer's name", stranger, "attest", await attestArgs(a, 2, r2), AUTH, sig("attest", a, [2, r2.role]));
  await refuse("a non-reviewer attests", stranger, "attest", await attestArgs(a, 3, stranger), code(2), sig("attest", a, [3, "stranger"]));
  await refuse("a removed reviewer attests", r5, "attest", await attestArgs(c, 1, r5), code(2), sig("attest", c, [1, r5.role]));
  await refuse("a duplicate attestation", r1, "attest", await attestArgs(a, 3, r1), code(6), sig("attest", a, [3, r1.role]));
  await refuse("an attestation of a version that does not exist", r1, "attest", await attestArgs(a, 99, r1), code(5), sig("attest", a, [99, r1.role]));
  await refuse("an attestation of version 0", r1, "attest", await attestArgs(a, 0, r1), code(5), sig("attest", a, [0, r1.role]));
  await refuse("a reviewer for a document that was never anchored", a.owner, "add_reviewer", { doc_id: missing, reviewer: r1.pub }, code(1), sig("add_reviewer", missing, [r1.role]));
  await refuse("a reviewer who is already listed", a.owner, "add_reviewer", { doc_id: a.id, reviewer: r1.pub }, code(3), sig("add_reviewer", a, [r1.role]));
  await refuse("the removal of someone who is not a reviewer", a.owner, "remove_reviewer", { doc_id: a.id, reviewer: stranger.pub }, code(2), sig("remove_reviewer", a, ["stranger"]));

  // The two caps, on one document: 20 reviewers listed at once, 50 attestations on one version.
  for (let start = 0; start < MAX_ATTESTATIONS_PER_VERSION; start += MAX_REVIEWERS) {
    const round = reviewers.slice(start, Math.min(start + MAX_REVIEWERS, MAX_ATTESTATIONS_PER_VERSION));
    for (const r of round) await add(cap, r);
    if (start === 0) {
      const extra = reviewers[MAX_REVIEWERS];
      await refuse(`a reviewer above the cap of ${MAX_REVIEWERS}`, cap.owner, "add_reviewer", { doc_id: cap.id, reviewer: extra.pub }, code(4), sig("add_reviewer", cap, [extra.role]));
    }
    for (const r of round) {
      await attest(cap, 1, r);
      attested.push([cap, 1, r]);
    }
    // Make room for the next round; the attestations stay.
    if (start + MAX_REVIEWERS < MAX_ATTESTATIONS_PER_VERSION) for (const r of round) await remove(cap, r);
  }
  const last = reviewers[MAX_ATTESTATIONS_PER_VERSION];
  await add(cap, last);
  await refuse(`an attestation above the cap of ${MAX_ATTESTATIONS_PER_VERSION} per version`, last, "attest", await attestArgs(cap, 1, last), code(7), sig("attest", cap, [1, last.role]));

  // f. Keeper, over this run's entries only, on both contracts.
  const versionsSigned = [...new Set(attested.map(([doc, version]) => `${doc.id} ${version}`))].map((s) => s.split(" "));
  const keysFile = `${rel(DIR)}/keeper-keys.txt`;
  writeFileSync(
    join(ROOT, keysFile),
    [
      ...Object.values(docs).map((d) => `doc ${d.id}`),
      ...Object.values(docs).map((d) => signoffKeyLine("Reviewers", d.id)),
      ...versionsSigned.map(([id, version]) => signoffKeyLine("Attestations", id, Number(version))),
      "",
    ].join("\n"),
  );
  const own = ["--contract", `${REGISTRY}:registry`, "--contract", `${SIGNOFF}:generic`, "--no-expert", "--no-events", "--keys", keysFile];
  const forced = ["--threshold-days", "100", "--extend-to-days", "120"];
  keeper("inspect", "Read-only. This run's entries have the contracts' own 90 days; the instance and code entries have more.", ["inspect", ...own, ...forced], operator);
  const extended = keeper("extend", "The threshold is forced to 100 days so that this run's entries are selected; with the default 30 days nothing would be.", ["extend", ...own, ...forced], operator);
  if (!extended.transactions.length) throw new Error("keeper extend selected nothing");
  const repeat = keeper("extend repeat", "The same command again: everything is now above the threshold, so nothing is selected and nothing is sent.", ["extend", ...own, ...forced], operator);
  if (repeat.transactions.length) throw new Error("keeper extend repeat sent a transaction");

  // g. The published verifier, from npm, in a directory of its own.
  const scratch = mkdtempSync(join(tmpdir(), "doqtri-testnet-suite-"));
  const npm = spawnSync("npm", ["install", "--prefix", scratch, "--no-audit", "--no-fund", VERIFIER], { encoding: "utf8" });
  if (npm.status !== 0) throw new Error(`could not install ${VERIFIER} from npm: ${npm.stderr.trim().split("\n").pop()}`);
  // Found by its ending: under a symlinked temp directory npm writes the lockfile's paths in another form.
  const [, installed] = Object.entries(JSON.parse(readFileSync(join(scratch, "package-lock.json"), "utf8")).packages).find(([path]) => path.endsWith("node_modules/@usedoqtri/stellar-verify"));
  evidence.verifier = { package: VERIFIER, resolved: installed.resolved, integrity: installed.integrity };
  const verify = (what, expected, ...args) => {
    const done = spawnSync(join(scratch, "node_modules/.bin/doqtri-verify"), args.map(String), { cwd: ROOT, encoding: "utf8" });
    let out = {};
    try {
      out = JSON.parse(done.stdout);
    } catch {
      // Not JSON: recorded below as an error.
    }
    const result = out.result ?? "error";
    evidence.verifications.push({ what, command: `npx ${VERIFIER} ${args.join(" ")}`, expected, result, exitCode: done.status, reasons: out.reasons ?? [out.error?.message ?? done.stderr.trim()] });
    log(`verify  ${result === expected ? "ok" : "UNEXPECTED"}  ${result}  ${what}`);
  };
  const bundle = (doc, v, name = exportBundleFilename({ doc_id: doc.id, version: v.version }), sha256 = v.sha256) => {
    const chain = { networkPassphrase: Networks.TESTNET, registry: REGISTRY, signoff: SIGNOFF };
    const path = `${rel(DIR)}/${name}`;
    writeFileSync(join(ROOT, path), `${JSON.stringify(buildExportBundle(doc.id, { version: v.version, contentHash: sha256 }, { txHash: v.tx, ledger: v.ledger, registry: REGISTRY }, chain), null, 2)}\n`);
    return path;
  };
  const [a1, , a3] = a.versions;
  const tampered = a3.file.replace(/\.md$/, ".tampered.md");
  writeFileSync(join(ROOT, tampered), readFileSync(join(ROOT, a3.file), "utf8").replace("version 3", "version 4"));
  const tamperedSha = await sha256Hex(readFileSync(join(ROOT, tampered), "utf8"));
  const current = (doc) => doc.versions.at(-1);

  verify("file: the current version of document a", "match", "file", a3.file, a.id);
  verify("file: the current version of document b", "match", "file", current(docs.b).file, docs.b.id);
  verify("file: a document anchored once", "match", "file", current(c).file, c.id);
  verify("file: an older version of document a", "mismatch", "file", a1.file, a.id);
  verify("file: a tampered copy of document a", "mismatch", "file", tampered, a.id);
  verify("document: anchored", "match", "document", docs.e.id);
  verify("document: at this hash and version", "match", "document", docs.d.id, "--hash", current(docs.d).sha256, "--version", current(docs.d).version);
  verify("document: at a version it never reached", "mismatch", "document", docs.d.id, "--version", 9);
  verify("document: never anchored", "mismatch", "document", missing);
  verify("bundle: the current version, with its file", "match", "bundle", bundle(a, a3), "--file", a3.file);
  verify("bundle: an older version, by its transaction", "match", "bundle", bundle(a, a1), "--file", a1.file);
  verify("bundle: a tampered hash, with the tampered file", "mismatch", "bundle", bundle(a, a3, `${a.id}-v3.tampered.doqtri-bundle.json`, tamperedSha), "--file", tampered);
  verify("attestation: the current version", "match", "attestation", a.id, 3, r2.pub);
  verify("attestation: an older version", "match", "attestation", a.id, 1, r1.pub);
  verify("attestation: by a reviewer removed afterwards", "match", "attestation", c.id, 1, r4.pub);
  verify(`attestation: the last of ${MAX_ATTESTATIONS_PER_VERSION} on one version`, "match", "attestation", cap.id, 1, reviewers[MAX_ATTESTATIONS_PER_VERSION - 1].pub);
  verify("attestation: a stranger who never signed", "mismatch", "attestation", a.id, 3, stranger.pub);
  verify("attestation: a removed reviewer who never signed", "mismatch", "attestation", c.id, 1, r5.pub);
  verify("attestation: the reviewer refused above the cap", "mismatch", "attestation", cap.id, 1, last.pub);
  rmSync(scratch, { recursive: true, force: true });
}

/** Horizon's record of every account and transaction, then the totals and the two evidence files. */
async function finish() {
  const horizon = (path) => fetch(`${HORIZON}${path}`, { signal: AbortSignal.timeout(30000) }).catch(() => null);
  for (const a of evidence.accounts) {
    const res = await horizon(`/accounts/${a.account}/operations?order=asc&limit=1`);
    const first = res?.ok ? (await res.json())._embedded.records[0] : null;
    if (first?.type === "create_account") Object.assign(a, { createdBy: first.funder, createdAt: first.created_at, createdTx: first.transaction_hash });
  }
  for (const t of evidence.transactions) {
    for (let i = 0; i < 6 && t.successful === undefined; i++) {
      const res = await horizon(`/transactions/${t.hash}`);
      if (res?.ok) {
        const h = await res.json();
        Object.assign(t, { account: h.source_account, ledger: h.ledger, time: h.created_at, successful: h.successful, feeCharged: Number(h.fee_charged) });
      } else await sleep(3000);
    }
  }
  evidence.network.registryWasmAfter = await registryWasmHash().catch(() => null);
  evidence.feesChargedStroops = evidence.transactions.reduce((n, t) => n + (t.feeCharged ?? 0), 0);
  evidence.targets = targets(evidence);
  evidence.finishedAt = new Date().toISOString();
  const asExpected = evidence.transactions.every((t) => t.successful === (t.expected === "success"));
  const untouched = evidence.network.registryWasmBefore !== null && evidence.network.registryWasmBefore === evidence.network.registryWasmAfter;
  evidence.complete = !evidence.error && asExpected && untouched && evidence.targets.every((r) => r.met) && evidence.verifications.every((v) => v.result === v.expected);
  writeFileSync(`${DIR}.json`, `${JSON.stringify(evidence, null, 2)}\n`);
  writeFileSync(`${DIR}.md`, markdown(evidence));
  log(`\n${evidence.complete ? "COMPLETE" : "NOT COMPLETE"}  ${rel(DIR)}.md`);
  for (const r of evidence.targets) log(`  ${r.met ? "met  " : "SHORT"}  ${r.target}: ${r.got} of ${r.needed}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await run();
  } catch (e) {
    evidence.error = String(e instanceof Error ? e.message : e).split("\n")[0];
    console.error(`testnet suite: stopped (${evidence.error})`);
  }
  // A run that stopped halfway still writes what it signed. Not covered: a killed process, and a keeper that died before writing its report.
  await finish();
  process.exit(evidence.complete ? 0 : 1);
}
