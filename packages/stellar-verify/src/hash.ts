// SHA-256 exactly as the Doqtri app anchors it (doqtri/frontend/lib/stellar/hash.ts):
// over a file's raw bytes, or over a string's UTF-8 encoding with no BOM added
// and no newline or Unicode normalisation. A note is anchored as the UTF-8
// bytes of its markdown, which is what "Download anchored .md" writes, so a
// downloaded file hashes to its anchored hash as is.
//
// No imports beyond node:crypto, so the app's parity test can load this file.

import { createHash } from "node:crypto";

/** Lowercase hex SHA-256 of `data`: raw bytes, or a string's UTF-8 encoding. */
export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}
