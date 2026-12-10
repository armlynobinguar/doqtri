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
import { codeKey, contractDataKey, contractOf, describeKey, durabilityName, instanceKey, keyId, market, registry, signoff, variantParts } from "./keys.mjs";
import { contractAddressesIn, isSmartAccount, walletCandidates } from "./wallets.mjs";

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

/** Attempts per stellar.expert page when it answers 429 or 5xx. */
export const EXPERT_ATTEMPTS = 6;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One stellar.expert page. A 429 or 5xx is retried after its Retry-After
 * (seconds), else 2, 4, 8... seconds, up to EXPERT_ATTEMPTS tries.
 */
async function expertPage(url, fetchImpl, sleep) {
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetchImpl(url).catch((err) => {
      throw new Error(`stellar.expert unreachable: ${err?.message ?? err}`);
    });
    const retryable = res.status === 429 || res.status >= 500;
    if (res.ok || !retryable || attempt >= EXPERT_ATTEMPTS) {
      if (!res.ok) throw new Error(`stellar.expert answered HTTP ${res.status}${retryable ? ` after ${attempt} tries` : ""}`);
      return res.json();
    }
    const after = Number(res.headers?.get?.("retry-after"));
    await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 60) * 1000 : 2 ** attempt * 1000);
  }
}

/** Every storage key stellar.expert lists for the contract (any durability). */
export async function discoverExpert(baseUrl, contractId, fetchImpl = fetch, sleep = wait) {
  const keys = [];
  let url = `${baseUrl}/contract-data/${contractId}?limit=200&order=asc`;
  for (;;) {
    const body = await expertPage(url, fetchImpl, sleep);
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

/** Rounds of read-then-follow-up before collect stops: deep enough for doc -> reviewer wallet -> its code. */
const MAX_ROUNDS = 8;

/**
 * Builds the full key list for every contract and wallet, reads it, and
 * returns rows' inputs plus the reads. Discovery runs in rounds: read what is
 * new, then let each provider add keys from what came back, until nothing new
 * turns up.
 *
 *  - every contract: its instance, the code it runs, the stellar.expert listing
 *  - shared (the verifier and policy every wallet uses): instance and code,
 *    and only those listed entries whose key names a Doqtri wallet
 *  - registry: event discovery; each document's DocWorkspace probe and the
 *    Workspace it points to
 *  - signoff: Reviewers(doc) and Attestations(doc, 1..version) probes for
 *    every registry document read, and its own events
 *  - market: Template and Purchase keys from its events
 *  - wallets: `wallets` plus every contract address found in registry,
 *    signoff and market data; a candidate whose instance runs the smart-account
 *    wasm is kept with its code and listed storage, anything else is dropped
 *
 * A probe that comes back missing is dropped: most documents are in no
 * workspace and have no reviewers.
 */
export async function collect(
  server,
  { contracts, extraKeys = [], wallets = [], walletDiscovery = true, expertUrl, useEvents = true, fetchImpl = fetch, log = () => {} },
) {
  const keys = new Map(); // keyId -> { key, probe, role }
  const asked = new Set();
  const dropped = new Set();
  const reads = new Map();
  let latestLedger = 0;
  const add = (key, role, probe = false) => {
    const id = keyId(key);
    if (dropped.has(id)) return;
    if (!keys.has(id)) keys.set(id, { key, probe, role });
    else if (!probe) keys.get(id).probe = false;
  };
  const roleOf = new Map(contracts.map((c) => [c.id, c.role ?? c.provider]));
  const kept = new Set(contracts.map((c) => c.id));
  const only = (provider) => contracts.find((c) => c.provider === provider)?.id ?? null;
  const registryId = only("registry");
  const signoffId = only("signoff");
  const marketId = only("market");
  const sources = new Set([registryId, signoffId, marketId].filter(Boolean));
  const walletProbes = new Set();
  const walletsFound = new Set();
  const sharedListed = []; // { key, role }: a shared contract's keys, kept only when they name a Doqtri wallet
  const listed = async (contractId, role, shared = false) => {
    if (!expertUrl) return;
    const found = await discoverExpert(expertUrl, contractId, fetchImpl);
    if (role !== "wallet") log(`${contractId}: stellar.expert lists ${found.length} storage entries${shared ? ", kept only where they name a Doqtri wallet" : ""}`);
    if (shared) found.forEach((key) => sharedListed.push({ key, role }));
    else found.forEach((k) => add(k, role));
  };
  const queueWallet = (address) => {
    if (kept.has(address) || walletProbes.has(address)) return;
    walletProbes.add(address);
    add(instanceKey(address), "wallet", true);
  };

  for (const c of contracts) {
    const role = roleOf.get(c.id);
    add(instanceKey(c.id), role);
    await listed(c.id, role, c.provider === "shared");
    if (!useEvents) continue;
    if (c.provider === "registry") {
      const { docIds, workspaceIds } = await discoverRegistryEvents(server, c.id);
      log(`${c.id}: RPC events name ${docIds.length} documents, ${workspaceIds.length} workspaces`);
      docIds.forEach((d) => add(registry.doc(c.id, d), role));
      workspaceIds.forEach((w) => add(registry.workspace(c.id, w), role));
    } else if (c.provider === "signoff") {
      const { docIds, attestations } = await discoverSignoffEvents(server, c.id);
      log(`${c.id}: RPC events name ${docIds.length} documents, ${attestations.length} attested versions`);
      docIds.forEach((d) => add(signoff.reviewers(c.id, d), role, true));
      attestations.forEach(({ docId, version }) => add(signoff.attestations(c.id, docId, version), role, true));
    } else if (c.provider === "market") {
      const { templateIds, purchases } = await discoverMarketEvents(server, c.id);
      log(`${c.id}: RPC events name ${templateIds.length} templates, ${purchases.length} purchases`);
      templateIds.forEach((t) => add(market.template(c.id, t), role, true));
      purchases.forEach(({ templateId, buyer }) => add(market.purchase(c.id, templateId, buyer), role, true));
    }
  }
  extraKeys.forEach((k) => add(k, roleOf.get(contractOf(k)) ?? (k.switch().name === "contractCode" ? "code" : "contract")));
  wallets.forEach(queueWallet);

  const drain = async () => {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const fresh = [...keys.keys()].filter((id) => !asked.has(id));
      if (fresh.length === 0) break;
      fresh.forEach((id) => asked.add(id));
      const got = await readEntries(server, fresh.map((id) => keys.get(id).key));
      latestLedger = Math.max(latestLedger, got.latestLedger);
      for (const [id, v] of got.reads) reads.set(id, v);

      for (const id of fresh) {
        const entry = reads.get(id)?.entry;
        if (!entry) continue;
        const { key, role } = keys.get(id);
        if (key.switch().name !== "contractData") continue;
        const contract = contractOf(key);
        const isInstance = key.contractData().key().switch().name === "scvLedgerKeyContractInstance";
        if (isInstance && walletProbes.has(contract)) {
          if (!isSmartAccount(entry)) {
            keys.delete(id);
            dropped.add(id);
            continue;
          }
          walletsFound.add(contract);
          keys.get(id).probe = false;
          await listed(contract, "wallet");
        }
        if (isInstance) {
          const exec = entry.contractData().val().instance().executable();
          if (exec.switch().name === "contractExecutableWasm") add(codeKey(exec.wasmHash()), role);
          continue;
        }
        const parts = variantParts(key);
        if (contract === registryId && parts?.[0] === "Doc") {
          add(registry.docWorkspace(registryId, parts[1]), role, true);
          if (signoffId) {
            const doc = scValToNative(entry.contractData().val());
            add(signoff.reviewers(signoffId, parts[1]), roleOf.get(signoffId), true);
            for (let v = 1; v <= Number(doc?.version ?? 0); v += 1) add(signoff.attestations(signoffId, parts[1], v), roleOf.get(signoffId), true);
          }
        }
        if (contract === registryId && parts?.[0] === "DocWorkspace") {
          add(registry.workspace(registryId, scValToNative(entry.contractData().val())), role);
        }
        if (walletDiscovery && sources.has(contract)) {
          walletCandidates([{ id, key, contract }], reads, sources, kept).forEach(queueWallet);
        }
      }
    }
  };
  await drain();

  // Shared contracts (the WebAuthn verifier, the threshold policy) serve every
  // wallet on the network: keep only their entries that name a Doqtri wallet.
  if (sharedListed.length && walletsFound.size) {
    const mine = sharedListed.filter(({ key }) => [...contractAddressesIn(key.contractData().key())].some((a) => walletsFound.has(a)));
    log(`shared contracts: ${mine.length} of ${sharedListed.length} listed entries name a Doqtri wallet`);
    mine.forEach(({ key, role }) => add(key, role));
    await drain();
  }

  const coverage = {};
  if (registryId) {
    let docs = 0, nodeCount = 0, nodesKnown = 0;
    for (const [id, { key }] of keys) {
      if (contractOf(key) !== registryId) continue;
      const kind = variantParts(key)?.[0];
      if (kind === "Doc" && reads.get(id)?.entry) {
        docs += 1;
        nodeCount += Number(scValToNative(reads.get(id).entry.contractData().val()).node_count ?? 0);
      }
      if (kind === "Node") nodesKnown += 1;
    }
    coverage[registryId] = { documents: docs, nodeCountOnChain: nodeCount, nodeKeysKnown: nodesKnown };
  }

  const entries = [];
  for (const [id, { key, probe, role }] of keys) {
    if (probe && !reads.has(id)) continue;
    entries.push({ id, key, label: describeKey(key), contract: contractOf(key), role, durability: durabilityName(key) });
  }
  return { latestLedger, reads, entries, coverage, wallets: { candidates: walletProbes.size, found: [...walletsFound].sort() } };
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
