import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { backfillVersion, captureLatest, listSnapshots, type ChainReads } from "@/lib/snapshots/store";
import type { ChainDocument } from "@/lib/stellar/contract-client";
import type { DocumentHistory } from "@/lib/stellar/history";

/*
 * Storing snapshots (DOQ-74) with the ledger and Supabase faked: what is
 * stored, what is refused, and that only the chain's hash decides.
 */

const DOC = "84a0b0cf-e7d4-453d-a1bb-bf3e04a7738a";
const USER = "00000000-0000-4000-8000-000000000003";
const OWNER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const V1 = "# Roadmap\n\n## Launch\n";
const V1_HASH = "0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d";
const V2 = "# Roadmap\n\n## Launch\n\n## Docs\n";
const V2_HASH = "4a419e87612626d4af1158e69cb129de5832d322e6d1ab7031be821123653cab";

type Row = Record<string, unknown>;

/** Just enough of supabase-js for the store: insert, select one, delete, list. */
function fakeTable(opts: { rows?: Row[]; insertError?: { code: string; message: string } | null } = {}) {
  const rows: Row[] = [...(opts.rows ?? [])];
  const inserts: Row[] = [];
  let insertError = opts.insertError ?? null;
  const client = {
    from() {
      const filters: [string, unknown, "eq" | "neq"][] = [];
      const match = (row: Row) =>
        filters.every(([col, value, op]) => (op === "eq" ? row[col] === value : row[col] !== value));
      const chain = {
        insert(row: Row) {
          inserts.push(row);
          if (insertError) {
            const error = insertError;
            insertError = null;
            return Promise.resolve({ error });
          }
          if (rows.some((r) => r.document_id === row.document_id && r.version === row.version)) {
            return Promise.resolve({ error: { code: "23505", message: "duplicate key" } });
          }
          rows.push(row);
          return Promise.resolve({ error: null });
        },
        select() {
          return chain;
        },
        delete() {
          const del = {
            eq(col: string, value: unknown) {
              filters.push([col, value, "eq"]);
              return del;
            },
            neq(col: string, value: unknown) {
              filters.push([col, value, "neq"]);
              for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i])) rows.splice(i, 1);
              return Promise.resolve({ error: null });
            },
          };
          return del;
        },
        eq(col: string, value: unknown) {
          filters.push([col, value, "eq"]);
          return chain;
        },
        order() {
          return Promise.resolve({ data: rows.filter(match).sort((a, b) => Number(b.version) - Number(a.version)), error: null });
        },
        maybeSingle() {
          return Promise.resolve({ data: rows.find(match) ?? null, error: null });
        },
      };
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, rows, inserts };
}

function chainDoc(version: number, contentHash: string): ChainDocument {
  return { version, contentHash, nodeCount: 1, updatedAt: 1, owner: OWNER };
}

function history(extra: Partial<DocumentHistory> = {}): DocumentHistory {
  const v = (version: number, contentHash: string) => ({
    version,
    contentHash,
    txHash: "ab".repeat(32),
    closedAt: "2026-12-01T00:00:00Z",
    signer: OWNER,
    signerFrom: "call" as const,
  });
  return { owner: OWNER, versions: [v(1, V1_HASH), v(2, V2_HASH)], nodeEvents: [], nodes: [], ...extra };
}

function reads(overrides: Partial<ChainReads> = {}): ChainReads {
  return {
    readDocument: async () => chainDoc(2, V2_HASH),
    getHistory: async () => history(),
    ...overrides,
  };
}

describe("captureLatest", () => {
  it("stores the saved note as the latest version when it hashes to the ledger's hash", async () => {
    const t = fakeTable();
    const result = await captureLatest({ session: t.client, admin: t.client, docId: DOC, userId: USER, markdown: V2 }, reads());
    expect(result).toEqual({ ok: true, state: "stored", version: 2, contentHash: V2_HASH });
    expect(t.inserts).toEqual([
      { document_id: DOC, version: 2, content_hash: V2_HASH, markdown: V2, source: "anchor", created_by: USER },
    ]);
  });

  it("stores nothing when the saved note is not the anchored text", async () => {
    const t = fakeTable();
    const result = await captureLatest({ session: t.client, admin: t.client, docId: DOC, userId: USER, markdown: `${V2}more` }, reads());
    expect(result).toMatchObject({ ok: false, state: "not-current", version: 2 });
    expect(t.inserts).toEqual([]);
  });

  it("says when the note is not anchored, or the ledger can't be read", async () => {
    const t = fakeTable();
    const args = { session: t.client, admin: t.client, docId: DOC, userId: USER, markdown: V2 };
    expect(await captureLatest(args, reads({ readDocument: async () => null }))).toMatchObject({ state: "not-anchored" });
    expect(
      await captureLatest(args, reads({ readDocument: async () => Promise.reject(new Error("rpc down")) })),
    ).toMatchObject({ state: "unreachable" });
    expect(t.inserts).toEqual([]);
  });

  it("is idempotent: the same version captured twice is already stored", async () => {
    const t = fakeTable();
    const args = { session: t.client, admin: t.client, docId: DOC, userId: USER, markdown: V2 };
    await captureLatest(args, reads());
    expect(await captureLatest(args, reads())).toMatchObject({ ok: true, state: "already-stored", version: 2 });
    expect(t.rows).toHaveLength(1);
  });

  it("replaces a row for that version the chain contradicts", async () => {
    // An editor stored self-consistent but different text as v2 before it
    // was anchored. Readers already ignore it; the verified text replaces it.
    const t = fakeTable({
      rows: [{ document_id: DOC, version: 2, content_hash: V1_HASH, markdown: V1, source: "anchor", created_by: USER }],
    });
    const result = await captureLatest({ session: t.client, admin: t.client, docId: DOC, userId: USER, markdown: V2 }, reads());
    expect(result).toMatchObject({ ok: true, state: "stored", version: 2 });
    expect(t.rows).toEqual([expect.objectContaining({ version: 2, content_hash: V2_HASH, markdown: V2 })]);
  });

  it("passes on a database error", async () => {
    const t = fakeTable({ insertError: { code: "42501", message: "permission denied" } });
    const result = await captureLatest({ session: t.client, admin: t.client, docId: DOC, userId: USER, markdown: V2 }, reads());
    expect(result).toEqual({ ok: false, state: "error", message: "permission denied" });
  });
});

describe("backfillVersion", () => {
  const args = (t: ReturnType<typeof fakeTable>, version: number, markdown: string) => ({
    session: t.client,
    admin: t.client,
    docId: DOC,
    userId: USER,
    version,
    markdown,
  });

  it("stores a past version whose hash is the one Horizon holds for it", async () => {
    const t = fakeTable();
    expect(await backfillVersion(args(t, 1, V1), reads())).toEqual({ ok: true, state: "stored", version: 1, contentHash: V1_HASH });
    expect(t.inserts[0]).toMatchObject({ version: 1, source: "backfill" });
  });

  it("refuses a file whose hash is another version's", async () => {
    const t = fakeTable();
    const result = await backfillVersion(args(t, 1, V2), reads());
    expect(result).toMatchObject({ ok: false, state: "mismatch", version: 1 });
    expect(t.inserts).toEqual([]);
  });

  it("refuses a version that was never anchored", async () => {
    const t = fakeTable();
    expect(await backfillVersion(args(t, 7, V1), reads())).toMatchObject({ ok: false, state: "unknown-version", version: 7 });
  });

  it("refuses when the history could not number the versions", async () => {
    const t = fakeTable();
    const result = await backfillVersion(args(t, 1, V1), reads({ getHistory: async () => history({ incomplete: true }) }));
    expect(result).toMatchObject({ ok: false, state: "history-incomplete" });
    expect(t.inserts).toEqual([]);
  });

  it("refuses an oversized file before reading the ledger", async () => {
    const t = fakeTable();
    let read = false;
    const result = await backfillVersion(
      args(t, 1, "x".repeat(1_048_577)),
      reads({
        getHistory: async () => {
          read = true;
          return history();
        },
      }),
    );
    expect(result).toMatchObject({ ok: false, state: "too-large" });
    expect(read).toBe(false);
  });

  it("says when the history is unreadable or the note not anchored", async () => {
    const t = fakeTable();
    expect(await backfillVersion(args(t, 1, V1), reads({ getHistory: () => Promise.reject(new Error("down")) }))).toMatchObject({
      state: "unreachable",
    });
    expect(await backfillVersion(args(t, 1, V1), reads({ getHistory: async () => null }))).toMatchObject({ state: "not-anchored" });
  });
});

describe("listSnapshots", () => {
  it("lists stored versions newest first, without their text", async () => {
    const t = fakeTable({
      rows: [
        { document_id: DOC, version: 1, content_hash: V1_HASH, markdown: V1, source: "backfill", created_at: "2026-12-01" },
        { document_id: DOC, version: 2, content_hash: V2_HASH, markdown: V2, source: "anchor", created_at: "2026-12-02" },
      ],
    });
    expect(await listSnapshots(t.client, DOC)).toEqual([
      { version: 2, contentHash: V2_HASH, source: "anchor", createdAt: "2026-12-02" },
      { version: 1, contentHash: V1_HASH, source: "backfill", createdAt: "2026-12-01" },
    ]);
  });
});
