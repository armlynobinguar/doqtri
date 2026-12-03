// The export bundle: what the "Export bundle" button on a Doqtri audit page
// (/d/<docId>) downloads, and what `verifyBundle` checks. schema.json is the
// same format as a JSON Schema; test/bundle.test.ts keeps the two in step.
//
// No imports, so the app's tests can load this file to check what it exports.

export const BUNDLE_FORMAT = "doqtri-bundle/v1";

export interface Bundle {
  format: typeof BUNDLE_FORMAT;
  /** The document id the registry knows the note by. */
  doc_id: string;
  /** The anchored version this bundle is for. */
  version: number;
  /** Lowercase hex SHA-256 of the version's bytes (see hash.ts). */
  sha256: string;
  /** The transaction that anchored this version, if known. A claim: checked against RPC. */
  tx_hash: string | null;
  /** The ledger that transaction closed in, if known. A claim: checked against RPC. */
  ledger: number | null;
  /** Network passphrase, e.g. "Test SDF Network ; September 2015". */
  network_passphrase: string;
  /** DoqtriRegistry contract id. */
  registry_contract_id: string;
  /** DoqtriSignoff contract id, when the exporting app had one. */
  signoff_contract_id: string | null;
  /** When the bundle was exported (ISO 8601). Informational only. */
  exported_at?: string;
}

const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const CONTRACT = /^C[A-Z2-7]{55}$/;
const U32_MAX = 0xffffffff;

const FIELDS = new Set([
  "format",
  "doc_id",
  "version",
  "sha256",
  "tx_hash",
  "ledger",
  "network_passphrase",
  "registry_contract_id",
  "signoff_contract_id",
  "exported_at",
]);

/** Checks a parsed bundle's shape. Says nothing about whether its claims are true. */
export function validateBundle(value: unknown): { ok: true; bundle: Bundle } | { ok: false; errors: string[] } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, errors: ["a bundle is a JSON object"] };
  }
  const b = value as Record<string, unknown>;
  const errors: string[] = [];
  const need = (key: string, ok: boolean, what: string) => {
    if (!ok) errors.push(`${key}: ${what}, got ${JSON.stringify(b[key])}`);
  };
  const isInt = (v: unknown, min: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= U32_MAX;

  need("format", b.format === BUNDLE_FORMAT, `must be "${BUNDLE_FORMAT}"`);
  need("doc_id", typeof b.doc_id === "string" && DOC_ID.test(b.doc_id), "must be 1-64 letters, digits, - or _");
  need("version", isInt(b.version, 1), "must be a whole number from 1");
  need("sha256", typeof b.sha256 === "string" && HEX64.test(b.sha256), "must be 64 lowercase hex characters");
  need("tx_hash", b.tx_hash === null || (typeof b.tx_hash === "string" && HEX64.test(b.tx_hash)), "must be null or 64 lowercase hex characters");
  need("ledger", b.ledger === null || isInt(b.ledger, 1), "must be null or a whole number from 1");
  need("network_passphrase", typeof b.network_passphrase === "string" && b.network_passphrase.length > 0, "must be a network passphrase");
  need("registry_contract_id", typeof b.registry_contract_id === "string" && CONTRACT.test(b.registry_contract_id), "must be a contract id (C...)");
  need(
    "signoff_contract_id",
    b.signoff_contract_id === null || (typeof b.signoff_contract_id === "string" && CONTRACT.test(b.signoff_contract_id)),
    "must be null or a contract id (C...)",
  );
  if ("exported_at" in b) need("exported_at", typeof b.exported_at === "string", "must be a date-time string");
  for (const key of Object.keys(b)) if (!FIELDS.has(key)) errors.push(`${key}: not a ${BUNDLE_FORMAT} field`);
  return errors.length ? { ok: false, errors } : { ok: true, bundle: b as unknown as Bundle };
}
