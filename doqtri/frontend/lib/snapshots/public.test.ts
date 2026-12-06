import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { loadPublicSnapshots } from "@/lib/snapshots/public";

vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => ({}) }));

/*
 * What public pages get from stored versions (DOQ-74): text only when the
 * text is published, server-checked headings when only headings are, and
 * nothing otherwise. A mismatch never gives up anything.
 */

const DOC = "84a0b0cf-e7d4-453d-a1bb-bf3e04a7738a";
const V1 = "# Roadmap\n\n## Launch\n";
const V1_HASH = "0700caa3a529a946917051445ee64465d49e09c6aa85f56066d8cb3d78ab6b4d";
const V2 = "# Roadmap\n\n## Launch\n\n## Docs\n";
const V2_HASH = "4a419e87612626d4af1158e69cb129de5832d322e6d1ab7031be821123653cab";

function admin(opts: {
  flags?: { publish_headings: boolean; publish_snapshots: boolean } | null;
  flagsError?: boolean;
  rows?: { version: number; markdown: string; source: string }[];
  rowsError?: boolean;
}) {
  const asked: string[] = [];
  const client = {
    from(table: string) {
      asked.push(table);
      const q = {
        select: () => q,
        eq: () => q,
        in: async () => (opts.rowsError ? { data: null, error: { message: "no table" } } : { data: opts.rows ?? [], error: null }),
        maybeSingle: async () => (opts.flagsError ? { data: null, error: { message: "no column" } } : { data: opts.flags ?? null, error: null }),
      };
      return q;
    },
  };
  return { client: client as unknown as SupabaseClient, asked };
}

const versions = [
  { version: 1, contentHash: V1_HASH },
  { version: 2, contentHash: V2_HASH },
];

describe("loadPublicSnapshots", () => {
  it("gives nothing, and reads no snapshot, when neither headings nor text are published", async () => {
    const a = admin({ flags: { publish_headings: false, publish_snapshots: false }, rows: [{ version: 1, markdown: V1, source: "anchor" }] });
    expect((await loadPublicSnapshots(DOC, versions, "Roadmap", a.client)).size).toBe(0);
    expect(a.asked).toEqual(["documents"]);
  });

  it("gives the text itself when the text is published, for the browser to check", async () => {
    const a = admin({ flags: { publish_headings: false, publish_snapshots: true }, rows: [{ version: 1, markdown: V1, source: "backfill" }] });
    const got = await loadPublicSnapshots(DOC, versions, "Roadmap", a.client);
    expect(got.get(1)).toEqual({ version: 1, kind: "text", markdown: V1, source: "backfill" });
  });

  it("passes published text on even when it does not match: the browser marks it a mismatch", async () => {
    const a = admin({ flags: { publish_headings: false, publish_snapshots: true }, rows: [{ version: 2, markdown: V1, source: "anchor" }] });
    expect((await loadPublicSnapshots(DOC, versions, "", a.client)).get(2)).toMatchObject({ kind: "text", markdown: V1 });
  });

  it("with headings published, checks on the server and sends only headings", async () => {
    const a = admin({ flags: { publish_headings: true, publish_snapshots: false }, rows: [{ version: 2, markdown: V2, source: "anchor" }] });
    const got = (await loadPublicSnapshots(DOC, versions, "Roadmap", a.client)).get(2);
    expect(got).toMatchObject({ version: 2, kind: "headings", check: "verified" });
    expect(JSON.stringify(got)).not.toContain("## Docs");
    expect(got && "nodes" in got ? got.nodes.map((n) => n.label) : []).toEqual(["Roadmap", "Roadmap", "Launch", "Docs"]);
  });

  it("with headings published, a mismatch is reported with nothing from its text", async () => {
    const a = admin({ flags: { publish_headings: true, publish_snapshots: false }, rows: [{ version: 1, markdown: V2, source: "anchor" }] });
    const got = (await loadPublicSnapshots(DOC, versions, "Roadmap", a.client)).get(1);
    expect(got).toEqual({ version: 1, kind: "headings", check: "mismatch", source: "anchor" });
  });

  it("checks each version against its own hash", async () => {
    const a = admin({
      flags: { publish_headings: true, publish_snapshots: false },
      rows: [
        { version: 1, markdown: V1, source: "backfill" },
        { version: 2, markdown: V1, source: "anchor" },
      ],
    });
    const got = await loadPublicSnapshots(DOC, versions, "Roadmap", a.client);
    expect(got.get(1)).toMatchObject({ check: "verified" });
    expect(got.get(2)).toMatchObject({ check: "mismatch" });
  });

  it("is empty for a missing table or column, a missing note, a bad id or no versions", async () => {
    const flags = { publish_headings: true, publish_snapshots: true };
    expect((await loadPublicSnapshots(DOC, versions, "", admin({ flags, rowsError: true }).client)).size).toBe(0);
    expect((await loadPublicSnapshots(DOC, versions, "", admin({ flagsError: true }).client)).size).toBe(0);
    expect((await loadPublicSnapshots(DOC, versions, "", admin({ flags: null }).client)).size).toBe(0);
    expect((await loadPublicSnapshots("not-a-uuid", versions, "", admin({ flags }).client)).size).toBe(0);
    expect((await loadPublicSnapshots(DOC, [], "", admin({ flags }).client)).size).toBe(0);
  });
});
