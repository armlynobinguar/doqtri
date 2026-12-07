/**
 * `@usedoqtri/stellar-verify`: check Doqtri records on Stellar without trusting
 * Doqtri's website or database. Reads public Soroban RPC only.
 */

export { verifyAttestation, verifyBundle, verifyDocument, verifyFile } from "./verify.ts";
export type {
  AttestationVerification,
  BundleVerification,
  DocumentVerification,
  FileVerification,
  OnChainAttestation,
  OnChainDocument,
  Outcome,
  TransactionCheck,
} from "./verify.ts";
export { BUNDLE_FORMAT, validateBundle } from "./bundle.ts";
export type { Bundle } from "./bundle.ts";
export { sha256Hex } from "./hash.ts";
export { DEFAULT_NETWORK, NETWORKS, VerifyError } from "./chain.ts";
export type { NetworkConfig, RpcLike, VerifyErrorCode, VerifyOptions } from "./chain.ts";
