import { StrKey } from "@stellar/stellar-sdk";

/**
 * The SEP-1 stellar.toml served at /.well-known/stellar.toml (WP-4.8, DOQ-60).
 * Wallets find the web-auth endpoints (SEP-10 for G… accounts, SEP-45 for
 * passkey C… accounts) and the key that signs their challenges here.
 *
 * Every value comes from env, so staging and production publish their own
 * file. A field whose value is missing or malformed is left out rather than
 * emitted empty, and an endpoint is only advertised once its route is
 * switched on, so the file never points at a 404.
 */

/** The SEP-1 version this file follows. */
export const SEP1_VERSION = "2.7.0";

export const ORG_NAME = "Doqtri";
export const ORG_DESCRIPTION = "Markdown notes and mindmaps anchored on Stellar.";
/** SEP-1's ORG_GITHUB is the organization's account, not a repository. */
export const ORG_GITHUB = "armlynobinguar";

export const SEP10_PATH = "/api/auth/sep10";
export const SEP45_PATH = "/api/auth/sep45";

export type StellarTomlInput = {
  networkPassphrase: string;
  /** The site's origin; endpoints and ORG_URL are built from it. */
  siteUrl: string;
  /** Public G… key that signs SEP-10 / SEP-45 challenges. Never the secret. */
  signingKey?: string;
  sep10?: boolean;
  sep45?: boolean;
  /** SEP-45's web_auth_verify contract (C…). */
  webAuthContractId?: string;
  registryContractId?: string;
  signoffContractId?: string | null;
};

/**
 * A TOML basic string. JSON's escapes (\" \\ \n \uXXXX …) are all valid TOML
 * escapes; DEL is the one control character JSON leaves raw and TOML refuses.
 */
function str(value: string): string {
  return JSON.stringify(value).replace(/\x7f/g, "\\u007f");
}

/** SEP-1 wants https for ORG_URL and the endpoints; plain http only for local dev. */
function origin(siteUrl: string): string | null {
  try {
    const url = new URL(siteUrl);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return url.protocol === "https:" || (url.protocol === "http:" && local) ? url.origin : null;
  } catch {
    return null;
  }
}

const isAccount = (key: string | undefined): key is string => !!key && StrKey.isValidEd25519PublicKey(key);
const isContract = (id: string | null | undefined): id is string => !!id && StrKey.isValidContract(id);

export function buildStellarToml(input: StellarTomlInput): string {
  const site = origin(input.siteUrl);
  const signingKey = isAccount(input.signingKey) ? input.signingKey : null;
  const webAuthContract = isContract(input.webAuthContractId) ? input.webAuthContractId : null;

  const top: [string, string][] = [["VERSION", SEP1_VERSION]];
  if (input.networkPassphrase) top.push(["NETWORK_PASSPHRASE", input.networkPassphrase]);
  if (signingKey) top.push(["SIGNING_KEY", signingKey]);
  // SEP-10 needs SIGNING_KEY beside its endpoint; SEP-45 needs it and the contract.
  if (site && signingKey && input.sep10) top.push(["WEB_AUTH_ENDPOINT", `${site}${SEP10_PATH}`]);
  if (site && signingKey && webAuthContract && input.sep45) {
    top.push(["WEB_AUTH_FOR_CONTRACTS_ENDPOINT", `${site}${SEP45_PATH}`]);
  }
  if (webAuthContract) top.push(["WEB_AUTH_CONTRACT_ID", webAuthContract]);

  const docs: [string, string][] = [["ORG_NAME", ORG_NAME]];
  if (site) docs.push(["ORG_URL", site]);
  docs.push(["ORG_DESCRIPTION", ORG_DESCRIPTION], ["ORG_GITHUB", ORG_GITHUB]);

  // SEP-1 has no field for an app's own contracts, so they are listed as
  // comments: readable by people, ignored by parsers and validators. Only
  // valid C… IDs get here, so a comment can never break onto a new line.
  const contracts: string[] = [];
  if (isContract(input.registryContractId)) contracts.push(`# DoqtriRegistry: ${input.registryContractId}`);
  if (isContract(input.signoffContractId)) contracts.push(`# DoqtriSignoff: ${input.signoffContractId}`);

  const line = ([key, value]: [string, string]) => `${key} = ${str(value)}`;
  return [
    ...top.map(line),
    "",
    "[DOCUMENTATION]",
    ...docs.map(line),
    ...(contracts.length ? ["", "# Doqtri's Soroban contracts on this network:", ...contracts] : []),
    "",
  ].join("\n");
}
