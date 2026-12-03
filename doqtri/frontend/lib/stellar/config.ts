import { StrKey } from "@stellar/stellar-sdk";

/**
 * Next.js only inlines statically-written `process.env.NEXT_PUBLIC_*` reads into
 * the client bundle — a dynamic `process.env[name]` lookup is left untouched and
 * evaluates to undefined in the browser. Every public var must therefore be
 * spelled out literally, once, right here.
 */
const RAW = {
  NETWORK_PASSPHRASE: process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE,
  SOROBAN_RPC_URL: process.env.NEXT_PUBLIC_SOROBAN_RPC_URL,
  CONTRACT_ID: process.env.NEXT_PUBLIC_CONTRACT_ID,
  MARKET_CONTRACT_ID: process.env.NEXT_PUBLIC_MARKET_CONTRACT_ID,
  SIGNOFF_CONTRACT_ID: process.env.NEXT_PUBLIC_SIGNOFF_CONTRACT_ID,
  HORIZON_URL: process.env.NEXT_PUBLIC_HORIZON_URL,
  EXPERT_NETWORK: process.env.NEXT_PUBLIC_EXPERT_NETWORK,
  LAB_NETWORK: process.env.NEXT_PUBLIC_LAB_NETWORK,
  EXPERT_TX_BASE: process.env.NEXT_PUBLIC_EXPERT_TX_BASE,
  REGISTRY_EDITORS: process.env.NEXT_PUBLIC_REGISTRY_EDITORS,
} as const;

/** Dashboard values often arrive wrapped in quotes or with a stray newline. */
export function clean(raw: string | undefined): string {
  return raw?.trim().replace(/^["']|["']$/g, "") ?? "";
}

function env(name: keyof typeof RAW, fallback: string): string {
  return clean(RAW[name]) || fallback;
}

/**
 * Public testnet DoqtriRegistry (v2: one-call `anchor`, upgradeable) —
 * override via NEXT_PUBLIC_* in .env.local / Vercel.
 */
const TESTNET_CONTRACT =
  "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ";

/**
 * Registries this one took its documents from (scripts/migrate-registry.mjs).
 * Their writes are still part of a migrated document's history, which is
 * read from the ledger, so history looks at these contracts too.
 */
const TESTNET_LEGACY_CONTRACTS = ["CCB5DFZRFFDCIBV5H5KWO6UCVN4ZXIPUSXONMBA6HVF433SPO7YEWMSB"];

export const MAINNET_PASSPHRASE =
  "Public Global Stellar Network ; September 2015";

export const NETWORK_PASSPHRASE = env(
  "NETWORK_PASSPHRASE",
  "Test SDF Network ; September 2015",
);

/**
 * Every other network-dependent value derives from the passphrase, so a single
 * env var flips the whole app. Setting the passphrase without the matching
 * contract ID / RPC URL is the one combination that cannot be defaulted.
 */
export const IS_MAINNET = NETWORK_PASSPHRASE === MAINNET_PASSPHRASE;

/** The RPC the browser talks to: public by construction, it is in the bundle. */
const PUBLIC_RPC_URL = env(
  "SOROBAN_RPC_URL",
  IS_MAINNET ? "https://mainnet.sorobanrpc.com" : "https://soroban-testnet.stellar.org",
);

/**
 * The server's RPC (DOQ-7): SOROBAN_RPC_URL when set, else the public one.
 * A dedicated provider's URL usually carries its API key, so it lives in a
 * var without the NEXT_PUBLIC_ prefix, which Next never inlines into a
 * client bundle.
 */
export function serverRpcUrl(serverValue: string | undefined, publicUrl: string): string {
  return clean(serverValue) || publicUrl;
}

/**
 * The Soroban RPC every rpc.Server and contract Client in the app uses. On
 * the server (API routes, the relay, chain jobs, server components) it
 * prefers SOROBAN_RPC_URL; in the browser it is always the public URL. The
 * modules that build clients (contract-client, history, market-reads,
 * wallet-balance, …) run on both sides, which is why the choice is made
 * here rather than in a server-only module. Next compiles the
 * `typeof window` test to a constant, so the server branch is dropped from
 * client bundles, and even where it is not, the unprefixed var reads as
 * undefined in the browser. Never pass RPC_URL to a Client Component or put
 * it in a response: on the server it may hold that key. The SDK's HTTP
 * errors carry it too, so log a caught RPC error with logError
 * (lib/log-error.ts), never as a raw object.
 */
export const RPC_URL =
  typeof window === "undefined" ? serverRpcUrl(process.env.SOROBAN_RPC_URL, PUBLIC_RPC_URL) : PUBLIC_RPC_URL;

export const CONTRACT_ID = (() => {
  const id = env("CONTRACT_ID", "");
  // A dashboard value still naming a registry this app migrated away from is
  // stale, not a choice: its documents were copied to TESTNET_CONTRACT, and
  // writes the current code makes (anchor) don't exist on it.
  if (id && !TESTNET_LEGACY_CONTRACTS.includes(id)) return id;
  if (IS_MAINNET) {
    throw new Error(
      "NEXT_PUBLIC_CONTRACT_ID is required when NEXT_PUBLIC_NETWORK_PASSPHRASE is mainnet — " +
        "refusing to fall back to the testnet contract.",
    );
  }
  return TESTNET_CONTRACT;
})();

/**
 * Workspace editors on-chain (WP-1.4): writes on a document in a team
 * workspace go through the registry's `*_as` calls, which name the signer,
 * and a team document is assigned to its workspace after its first anchor.
 * Those calls exist only once the deployed registry runs the v3 code
 * (WP-1.3), so this stays off until the product owner upgrades it; until
 * then every write uses the owner-only calls, and the relay refuses the new
 * ones. Set NEXT_PUBLIC_REGISTRY_EDITORS=1 to switch.
 */
export const REGISTRY_EDITORS = ["1", "true"].includes(env("REGISTRY_EDITORS", "").toLowerCase());

/** Earlier registries whose writes still count toward a document's history. */
export const LEGACY_CONTRACT_IDS: readonly string[] =
  CONTRACT_ID === TESTNET_CONTRACT ? TESTNET_LEGACY_CONTRACTS : [];

/** Public testnet TemplateMarket (progress/004). */
const TESTNET_MARKET_CONTRACT = "CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2";

/**
 * The template marketplace contract, or null where it isn't deployed. Like
 * CONTRACT_ID it never falls back to the testnet contract on mainnet; unlike
 * it, a missing id switches the marketplace off instead of failing the app.
 */
export const MARKET_CONTRACT_ID: string | null = env("MARKET_CONTRACT_ID", "") || (IS_MAINNET ? null : TESTNET_MARKET_CONTRACT);

/**
 * The DoqtriSignoff contract (WP-4.8), or null until it is deployed. It has no
 * testnet default yet; the stellar.toml lists it once this is set. A value
 * that is not a contract address (C…) counts as unset, with one warning, so
 * nothing indexes or advertises it.
 */
export const SIGNOFF_CONTRACT_ID: string | null = (() => {
  const id = env("SIGNOFF_CONTRACT_ID", "");
  if (!id) return null;
  if (StrKey.isValidContract(id)) return id;
  console.warn("NEXT_PUBLIC_SIGNOFF_CONTRACT_ID is not a contract address (C…); DoqtriSignoff is treated as not deployed.");
  return null;
})();

export const HORIZON_URL = env(
  "HORIZON_URL",
  IS_MAINNET ? "https://horizon.stellar.org" : "https://horizon-testnet.stellar.org",
);

/** stellar.expert and Stellar Lab disagree on the mainnet slug: `public` vs `mainnet`. */
const EXPERT_NETWORK = env("EXPERT_NETWORK", IS_MAINNET ? "public" : "testnet");
const LAB_NETWORK = env("LAB_NETWORK", IS_MAINNET ? "mainnet" : "testnet");

export const EXPERT_TX_BASE = env(
  "EXPERT_TX_BASE",
  `https://stellar.expert/explorer/${EXPERT_NETWORK}/tx`,
);

export function expertTxUrl(hash: string) {
  return `${EXPERT_TX_BASE}/${hash}`;
}

/** Contract pages live next to tx pages: `.../explorer/<network>/contract/<id>`. */
export function expertContractUrl(id: string) {
  return `${EXPERT_TX_BASE.replace(/\/tx$/, "")}/contract/${id}`;
}

/** stellar.expert's public API summary of a contract, including its invocation count. */
export function expertApiContractUrl(id: string) {
  return `https://api.stellar.expert/explorer/${EXPERT_NETWORK}/contract/${id}`;
}

/** Classic (`G…`) account pages: `.../explorer/<network>/account/<id>`. */
export function expertAccountUrl(id: string) {
  return `${EXPERT_TX_BASE.replace(/\/tx$/, "")}/account/${id}`;
}

/** The right stellar.expert page for any address: contract (`C…`) or account (`G…`). */
export function expertAddressUrl(id: string) {
  return id.startsWith("C") ? expertContractUrl(id) : expertAccountUrl(id);
}

export function labContractUrl(id = CONTRACT_ID) {
  return `https://lab.stellar.org/r/${LAB_NETWORK}/contract/${id}`;
}
