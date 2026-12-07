import { describe, expect, it } from "vitest";
import { sha256Hex, sha256HexBytes } from "@/lib/stellar/hash";
// The verifier's hash (packages/stellar-verify, DOQ-64), which reviewers run
// outside the app. It must hash exactly the bytes the app anchors.
import { sha256Hex as verifierSha256Hex } from "../../../../packages/stellar-verify/src/hash";

const TEXTS = [
  "",
  "abc",
  // A real staging note, anchored as v2 of 7f290b08-f512-46bc-80b7-46644fe8a23d.
  "# Chain Note\n\n## Build the thing\n\nFirst version.\n\nSecond version.",
  "line\r\nendings\rmixed\n",
  "﻿leading BOM is content, not stripped",
  "é and é stay distinct",
  "🙂 漢字 Ελληνικά עברית",
  "lone surrogate \uD800 becomes U+FFFD",
  "nul \u0000 inside",
  "x".repeat(100_000),
];

describe("hash parity with @usedoqtri/stellar-verify", () => {
  it.each(TEXTS.map((t) => [JSON.stringify(t).slice(0, 40), t]))("text %s", async (_, text) => {
    expect(verifierSha256Hex(text)).toBe(await sha256Hex(text));
    expect(verifierSha256Hex(new TextEncoder().encode(text))).toBe(await sha256Hex(text));
  });

  it("raw bytes, including ones that are not UTF-8", async () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    const invalid = Uint8Array.from([0xff, 0xfe, 0xc3, 0x28, 0x80]);
    // A view into a larger buffer: only its own bytes count.
    const view = new Uint8Array(all.buffer, 10, 20);
    for (const bytes of [all, invalid, view, new Uint8Array()]) {
      expect(verifierSha256Hex(bytes)).toBe(await sha256HexBytes(bytes));
    }
  });
});
