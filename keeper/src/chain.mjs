// Network side: discover keys, read TTLs, send ExtendFootprintTTL / RestoreFootprint.
import {
  Account,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { codeKey, contractDataKey, contractOf, describeKey, durabilityName, instanceKey, keyId, registry, variantParts } from "./keys.mjs";

/** stellar.expert's storage listing, the only full index of a contract's keys. */
export const EXPERT_API = {
  [Networks.TESTNET]: "https://api.stellar.expert/explorer/testnet",
  [Networks.PUBLIC]: "https://api.stellar.expert/explorer/public",
};

const ENTRIES_PER_READ = 200; // getLedgerEntries' limit

/** Reads keys in chunks. Returns { latestLedger, reads: Map<keyId, { liveUntil, entry }> }. */
export async function readEntries(server, keys) {
  const reads = new Map();
  let latestLedger = 0;
  for (let i = 0; i < keys.length; i += ENTRIES_PER_READ) {
    const res = await server.getLedgerEntries(...keys.slice(i, i + ENTRIES_PER_READ));
    latestLedger = Math.max(latestLedger, res.latestLedger);
    for (const e of res.entries) reads.set(keyId(e.key), { liveUntil: e.liveUntilLedgerSeq ?? 0, entry: e.val });
  }
  if (keys.length === 0) latestLedger = (await server.getLatestLedger()).sequence;
  return { latestLedger, reads };
}

/** Every storage key stellar.expert lists for the contract (any durability). */
export async function discoverExpert(baseUrl, contractId, fetchImpl = fetch) {
  const keys = [];
  let url = `${baseUrl}/contract-data/${contractId}?limit=200&order=asc`;
  for (;;) {
    const res = await fetchImpl(url).catch((err) => {
      throw new Error(`stellar.expert unreachable: ${err?.message ?? err}`);
    });
    if (!res.ok) throw new Error(`stellar.expert answered HTTP ${res.status}`);
    const body = await res.json();
    const records = body._embedded?.records ?? [];
    for (const r of records) keys.push(contractDataKey(contractId, xdr.ScVal.fromXDR(r.key, "base64"), r.durability === "temporary" ? "temporary" : "persistent"));
    if (records.length < 200) return keys;
    url = new URL(body._links.next.href, baseUrl).toString();
  }
}

const sym = (s) => xdr.ScVal.scvSymbol(s).toXDR("base64");

/** How far back event discovery looks: about 7 days of ledgers, what testnet RPC keeps. */
export const EVENT_WINDOW_LEDGERS = 120_000;

/**
 * Every event matching `filters` still held by the RPC, page by page, handed
 * to `onEvent`. A window start older than the RPC's retention is retried from
 * the oldest ledger the error names.
 */
export async function scanEvents(server, filters, onEvent) {
  const { sequence } = await server.getLatestLedger();
  let page = await server.getEvents({ startLedger: Math.max(1, sequence - EVENT_WINDOW_LEDGERS), filters, limit: 1000 }).catch(async (err) => {
    // The window start fell outside retention: the error names the oldest ledger kept.
    const oldest = Number(String(err?.message ?? err).match(/(\d+)\s*-\s*\d+/)?.[1]);
    if (!oldest) throw err;
    return server.getEvents({ startLedger: oldest, filters, limit: 1000 });
  });
  for (;;) {
    page.events.forEach(onEvent);
    if (page.events.length < 1000) return;
    page = await server.getEvents({ cursor: page.cursor, filters, limit: 1000 });
  }
}

/**
 * Document and workspace ids from the registry's events still held by the RPC
 * (about 7 days on testnet). Every `doqtri` event's value is a doc id.
 * `doqtri_ws` `assign`/`unassign` carry (doc_id, workspace_id, ...); the
 * other workspace events' value starts with the workspace id.
 */
export async function discoverRegistryEvents(server, contractId) {
  const docIds = new Set();
  const workspaceIds = new Set();
  const filters = [
    { type: "contract", contractIds: [contractId], topics: [[sym("doqtri"), "*"], [sym("doqtri"), "*", "*"]] },
    { type: "contract", contractIds: [contractId], topics: [[sym("doqtri_ws"), "*"]] },
  ];
  await scanEvents(server, filters, (ev) => {
    const topic0 = scValToNative(ev.topic[0]);
    const value = scValToNative(ev.value);
    if (topic0 === "doqtri" && typeof value === "string") docIds.add(value);
    if (topic0 !== "doqtri_ws" || !Array.isArray(value)) return;
    const action = scValToNative(ev.topic[1]);
    if (action === "assign" || action === "unassign") {
      docIds.add(value[0]);
      workspaceIds.add(value[1]);
    } else if (typeof value[0] === "string") {
      workspaceIds.add(value[0]);
    }
  });
  return { docIds: [...docIds], workspaceIds: [...workspaceIds] };
}

/**
 * Documents and attested versions from DoqtriSignoff's events: every
 * `("signoff", add|remove|attest, doc_id)` names a document, and an `attest`
 * value starts with the version signed.
 */
export async function discoverSignoffEvents(server, contractId) {
  const docIds = new Set();
  const attested = new Map(); // "doc\u0000version" -> { docId, version }
  const filters = [{ type: "contract", contractIds: [contractId], topics: [[sym("signoff"), "*", "*"]] }];
  await scanEvents(server, filters, (ev) => {
    const docId = scValToNative(ev.topic[2]);
    if (typeof docId !== "string") return;
    docIds.add(docId);
    const value = scValToNative(ev.value);
    if (scValToNative(ev.topic[1]) === "attest" && Array.isArray(value) && Number.isInteger(Number(value[0]))) {
      const version = Number(value[0]);
      attested.set(`${docId}\u0000${version}`, { docId, version });
    }
  });
  return { docIds: [...docIds], attestations: [...attested.values()] };
}

/**
 * Templates and purchases from TemplateMarket's events: every
 * `("market", listed|price|listing|sold|tip)` value starts with the template
 * id, and a `sold` value's second field is the buyer.
 */
export async function discoverMarketEvents(server, contractId) {
  const templateIds = new Set();
  const purchases = new Map();
  const filters = [{ type: "contract", contractIds: [contractId], topics: [[sym("market"), "*"]] }];
  await scanEvents(server, filters, (ev) => {
    const value = scValToNative(ev.value);
    if (!Array.isArray(value) || typeof value[0] !== "string") return;
    templateIds.add(value[0]);
    if (scValToNative(ev.topic[1]) === "sold" && typeof value[1] === "string") {
      purchases.set(`${value[0]}\u0000${value[1]}`, { templateId: value[0], buyer: value[1] });
    }
  });
  return { templateIds: [...templateIds], purchases: [...purchases.values()] };
}

/**
 * Builds the full key list for every contract, reads it, and returns rows'
 * inputs plus the reads. Registry-only extras: event discovery, each
 * document's DocWorkspace probe and the Workspace it points to.
 * A probe that comes back missing is dropped: most documents are in no workspace.
 */
export async function collect(server, { contracts, extraKeys = [], expertUrl, useEvents = true, fetchImpl = fetch, log = () => {} }) {
  const keys = new Map(); // keyId -> { key, probe }
  const add = (key, probe = false) => {
    const id = keyId(key);
    if (!keys.has(id)) keys.set(id, { key, probe });
    else if (!probe) keys.get(id).probe = false;
  };
  const coverage = {};

  for (const { id: contractId, provider } of contracts) {
    add(instanceKey(contractId));
    const { reads } = await readEntries(server, [instanceKey(contractId)]);
    const inst = reads.get(keyId(instanceKey(contractId)))?.entry;
    const exec = inst?.contractData().val().instance().executable();
    if (exec?.switch().name === "contractExecutableWasm") add(codeKey(exec.wasmHash()));
    if (expertUrl) {
      const listed = await discoverExpert(expertUrl, contractId, fetchImpl);
      log(`${contractId}: stellar.expert lists ${listed.length} storage entries`);
      listed.forEach((k) => add(k));
    }
    if (provider === "registry" && useEvents) {
      const { docIds, workspaceIds } = await discoverRegistryEvents(server, contractId);
      log(`${contractId}: RPC events name ${docIds.length} documents, ${workspaceIds.length} workspaces`);
      docIds.forEach((d) => add(registry.doc(contractId, d)));
      workspaceIds.forEach((w) => add(registry.workspace(contractId, w)));
    }
  }
  extraKeys.forEach((k) => add(k));

  // Registry documents: probe DocWorkspace, then follow it to the Workspace.
  const registryIds = new Set(contracts.filter((c) => c.provider === "registry").map((c) => c.id));
  for (const { key } of [...keys.values()]) {
    const parts = variantParts(key);
    if (registryIds.has(contractOf(key)) && parts?.[0] === "Doc") add(registry.docWorkspace(contractOf(key), parts[1]), true);
  }
  const { latestLedger, reads } = await readEntries(server, [...keys.values()].map((v) => v.key));
  const followUps = [];
  for (const [id, { key }] of keys) {
    const c = contractOf(key);
    if (registryIds.has(c) && variantParts(key)?.[0] === "DocWorkspace" && reads.get(id)?.entry) {
      const ws = scValToNative(reads.get(id).entry.contractData().val());
      const wsKey = registry.workspace(c, ws);
      if (!keys.has(keyId(wsKey))) followUps.push(wsKey);
    }
  }
  if (followUps.length) {
    followUps.forEach((k) => add(k));
    const more = await readEntries(server, followUps);
    for (const [id, v] of more.reads) reads.set(id, v);
  }

  // Coverage: nodes the registry counts against nodes the keeper knows.
  for (const contractId of registryIds) {
    let docs = 0, nodeCount = 0, nodesKnown = 0;
    for (const [id, { key }] of keys) {
      if (contractOf(key) !== contractId) continue;
      const kind = variantParts(key)?.[0];
      if (kind === "Doc" && reads.get(id)?.entry) {
        docs += 1;
        nodeCount += Number(scValToNative(reads.get(id).entry.contractData().val()).node_count ?? 0);
      }
      if (kind === "Node") nodesKnown += 1;
    }
    coverage[contractId] = { documents: docs, nodeCountOnChain: nodeCount, nodeKeysKnown: nodesKnown };
  }

  const entries = [];
  for (const [id, { key, probe }] of keys) {
    if (probe && !reads.has(id)) continue;
    entries.push({ id, key, label: describeKey(key), contract: contractOf(key), durability: durabilityName(key) });
  }
  return { latestLedger, reads, entries, coverage };
}

/**
 * Builds, simulates and (unless dryRun) signs, sends and polls one
 * footprint-only transaction. `kind` is "extend" (keys read-only) or
 * "restore" (keys read-write). Never throws: failures come back as { ok: false }.
 * `canSpend(fee)` is asked before sending; false aborts the batch unsent.
 * A transaction still pending after polling is `unconfirmed`, not failed.
 */
export async function sendFootprintTx(server, { kind, keys, extendTo, signer, passphrase, dryRun, canSpend = () => true, pollAttempts = 30 }) {
  try {
    const account = signer ? await server.getAccount(signer.publicKey()) : new Account(Keypair.random().publicKey(), "0");
    const data = new SorobanDataBuilder();
    if (kind === "extend") data.setReadOnly(keys);
    else data.setReadWrite(keys);
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
      .setSorobanData(data.build())
      .addOperation(kind === "extend" ? Operation.extendFootprintTtl({ extendTo }) : Operation.restoreFootprint({}))
      .setTimeout(120)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) return { ok: false, error: `simulation failed: ${sim.error}` };
    const fee = Number(sim.minResourceFee);
    if (dryRun) return { ok: true, fee };
    const prepared = rpc.assembleTransaction(tx, sim).build();
    if (!canSpend(Number(prepared.fee))) return { ok: false, aborted: true, fee: Number(prepared.fee), error: "fee cap reached: batch not sent" };
    prepared.sign(signer);
    const sent = await server.sendTransaction(prepared);
    if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
      return { ok: false, hash: sent.hash, error: `send ${sent.status}${sent.errorResult ? `: ${sent.errorResult.result().switch().name}` : ""}` };
    }
    const res = await server.pollTransaction(sent.hash, { attempts: pollAttempts });
    if (res.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
      return { ok: false, unconfirmed: true, hash: sent.hash, fee: Number(prepared.fee), error: `unconfirmed, check ${sent.hash}` };
    }
    const ok = res.status === rpc.Api.GetTransactionStatus.SUCCESS;
    return { ok, hash: sent.hash, fee: Number(prepared.fee), ...(ok ? {} : { error: `transaction ${res.status}` }) };
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err) };
  }
}
