import { describe, expect, it } from "vitest";
import { checkLabel, checkSnapshotText, verifiedText } from "@/lib/snapshots/check";

/*
 * A stored snapshot against the ledger's hash (DOQ-74). The vectors are the
 * ones pinned in backend/tests/document_snapshots.test.sql, so Postgres's
 * check constraint and the app hash the same bytes.
 */

const ROADMAP = "# Roadmap\n\n## Launch\n";
const ROADMAP_HASH = "0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d";
const UNICODE = "# Café ✓\r\n\n## Ship 🚀\n";
const UNICODE_HASH = "7e574153a756f0cc51820d2bb75a7eefd4914a7532e55387cba09c29014cb0c1";

describe("checkSnapshotText", () => {
  it("verifies text whose SHA-256 is the version's anchored hash", async () => {
    expect(await checkSnapshotText(ROADMAP, ROADMAP_HASH)).toEqual({ state: "verified", hash: ROADMAP_HASH });
  });

  it("hashes multi-byte text and CRLF as UTF-8, the way the anchor did", async () => {
    expect((await checkSnapshotText(UNICODE, UNICODE_HASH)).state).toBe("verified");
  });

  it("accepts the chain hash in upper case", async () => {
    expect((await checkSnapshotText(ROADMAP, ROADMAP_HASH.toUpperCase())).state).toBe("verified");
  });

  it("is a mismatch when one byte differs", async () => {
    const check = await checkSnapshotText(ROADMAP.replace("Launch", "Launch!"), ROADMAP_HASH);
    expect(check.state).toBe("mismatch");
    expect(check).toMatchObject({ reason: "its SHA-256 is not the hash anchored for this version" });
  });

  it("is a mismatch when only line endings differ", async () => {
    expect((await checkSnapshotText(ROADMAP.replace(/\n/g, "\r\n"), ROADMAP_HASH)).state).toBe("mismatch");
  });

  it("is a mismatch with a trailing newline added or dropped", async () => {
    expect((await checkSnapshotText(ROADMAP.trimEnd(), ROADMAP_HASH)).state).toBe("mismatch");
    expect((await checkSnapshotText(`${ROADMAP}\n`, ROADMAP_HASH)).state).toBe("mismatch");
  });

  it("is a mismatch with no chain hash, or a malformed one, to compare with", async () => {
    for (const bad of [null, undefined, "", "abc", `${ROADMAP_HASH}00`, "zz".repeat(32)]) {
      const check = await checkSnapshotText(ROADMAP, bad);
      expect(check.state).toBe("mismatch");
      expect(check).toMatchObject({ reason: "no anchored hash to compare it with" });
    }
  });

  it("never trusts the row: only the chain's hash decides", async () => {
    // A row whose own content_hash matches its (tampered) text is still a
    // mismatch when the ledger anchored something else.
    const tampered = "# Roadmap\n\n## Launch (done!)\n";
    expect((await checkSnapshotText(tampered, ROADMAP_HASH)).state).toBe("mismatch");
  });
});

describe("verifiedText", () => {
  it("hands back the text only when it verified", async () => {
    expect(await verifiedText(ROADMAP, ROADMAP_HASH)).toBe(ROADMAP);
    expect(await verifiedText(`${ROADMAP} `, ROADMAP_HASH)).toBeNull();
  });
});

describe("checkLabel", () => {
  it("says verified against chain or mismatch", () => {
    expect(checkLabel({ state: "verified" })).toBe("verified against chain");
    expect(checkLabel({ state: "mismatch" })).toBe("mismatch");
  });
});
