// Which contracts the keeper keeps on each network, and how it finds their keys. Pure: no network.
import { Networks } from "@stellar/stellar-sdk";

/**
 * The OpenZeppelin smart account every passkey wallet runs: SDF's canonical
 * deployment, the same hash on testnet and mainnet
 * (doqtri/frontend/lib/stellar/smart-wallet-config.ts).
 */
export const SMART_ACCOUNT_WASM_HASH = "1b5f4534a76322da2ad7c745f6900857a6802b0ca79850c35a03561df997785a";

/**
 * How the keeper finds a contract's keys:
 *  registry  DoqtriRegistry: events, DocWorkspace probes, Workspace follow-ups
 *  signoff   DoqtriSignoff: Reviewers / Attestations probes for every registry
 *            document and version, and its own events
 *  market    TemplateMarket: Template and Purchase keys from its events
 *  generic   instance, code, the stellar.expert listing and listed keys only
 *  shared    a contract every wallet on the network uses (the WebAuthn verifier,
 *            the threshold policy): instance and code, and only the listed
 *            entries whose key names a Doqtri wallet; never the whole network's
 *  wallet    a passkey smart wallet (an instance of SMART_ACCOUNT_WASM_HASH)
 */
export const PROVIDERS = ["registry", "signoff", "market", "generic", "shared", "wallet"];

/**
 * Every contract Doqtri depends on, per network. `role` names it in reports.
 * The verifier and policy are shared by every passkey wallet: if either
 * archives, no wallet can sign. Mainnet has only the registry and the
 * canonical wallet contracts today; add the others here when they deploy.
 */
export const CATALOG = {
  testnet: [
    { role: "registry", id: "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ", provider: "registry" },
    { role: "signoff", id: "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD", provider: "signoff" },
    { role: "market", id: "CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2", provider: "market" },
    { role: "fee-forwarder", id: "CCBBXJSS7DUT34QDJOMZLAYMYOT4Q73NUSY573G4STXFUBSYXDKUBUHV", provider: "generic" },
    { role: "webauthn-verifier", id: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F", provider: "shared" },
    { role: "threshold-policy", id: "CB3FATQKCIRIQOCYRUPCQ2KREQ7T4RPKS7EAEOZWPEPUKWEDRVROBCEG", provider: "shared" },
  ],
  mainnet: [
    { role: "registry", id: "CCP5KFIWLUNPV2G7ATBKFMIZF54JYRC343P5JCTARC4PRTGM23IU6ET4", provider: "registry" },
    { role: "webauthn-verifier", id: "CB7HENHJ7NF34I5FFXQK7D5I3WWQRGB5O5XO77D3NXMT7LM7LOKRQ5YR", provider: "shared" },
    { role: "threshold-policy", id: "CCEJBH26V7REDWKKAV5TYF3M7NF2OZBELBK2DZTVX3BRNEPVCOAZXJUF", provider: "shared" },
  ],
};

/** "testnet", "mainnet", or null for any other passphrase. */
export function networkName(passphrase) {
  if (passphrase === Networks.TESTNET) return "testnet";
  if (passphrase === Networks.PUBLIC) return "mainnet";
  return null;
}

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;

/**
 * One `--contract` value: `C…`, `C…:<provider>` or `C…:<provider>:<role>`.
 * A bare id takes the catalog's provider and role when it is listed there,
 * else `generic`.
 */
export function parseContractSpec(spec, catalog = []) {
  const [id, provider, role] = spec.split(":");
  if (!CONTRACT_ID.test(id ?? "")) throw new Error(`not a contract id: ${id}`);
  const known = catalog.find((c) => c.id === id);
  const target = { id, provider: provider || known?.provider || "generic", role: role || known?.role || (provider && provider !== "generic" ? provider : "contract") };
  if (!PROVIDERS.includes(target.provider)) throw new Error(`unknown key provider ${target.provider} for ${id}`);
  return target;
}

/**
 * The contracts a run keeps: the `--contract` values when any are given,
 * else the network's catalog. A network outside the catalog needs them.
 * At most one registry, signoff and market: their probes pair with each other.
 */
export function resolveTargets(network, specs = []) {
  const catalog = CATALOG[network] ?? [];
  const targets = specs.length ? specs.map((s) => parseContractSpec(s, catalog)) : catalog.map((c) => ({ ...c }));
  if (targets.length === 0) throw new Error(`no contracts are known for ${network ?? "this network"}: pass --contract`);
  const seen = new Set();
  for (const t of targets) {
    if (seen.has(t.id)) throw new Error(`${t.id} is listed twice`);
    seen.add(t.id);
  }
  for (const p of ["registry", "signoff", "market"]) {
    if (targets.filter((t) => t.provider === p).length > 1) throw new Error(`only one ${p} contract per run`);
  }
  return targets;
}

/** `{ registry, signoff, market }` ids of a run's targets, for keys-file lines. */
export function roleIds(targets) {
  const ids = {};
  for (const t of targets) if (["registry", "signoff", "market"].includes(t.provider)) ids[t.provider] = t.id;
  return ids;
}
