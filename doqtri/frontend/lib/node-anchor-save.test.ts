import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const rpc = vi.fn(async () => ({ data: 1, error: null as { message: string } | null }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => ({ rpc }) }));

import { anchorsAfterSave, anchorsBeforeSave } from "@/lib/node-anchor-save";

const DOC = "doc";
const NOTE = { title: "Plan", markdown: "# Build\n\n# Ship", version: 4 };
const THREAD = { id: "t", node_id: "h1", node_label: "Ship", detached: false };

/** A session client over fixed rows; `reads` lists the tables asked for. */
function client(threads: unknown[] | Error, reads: string[] = [], plans: unknown[] = []) {
  const from = (table: string) => {
    reads.push(table);
    const query = {
      select: () => query,
      eq: () => query,
      neq: async () => {
        const rows = table === "node_plans" ? plans : threads;
        return rows instanceof Error ? { data: null, error: { message: rows.message } } : { data: rows, error: null };
      },
      maybeSingle: async () => ({ data: NOTE, error: null }),
    };
    return query;
  };
  return { from } as unknown as SupabaseClient;
}

beforeEach(() => {
  rpc.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("around a save", () => {
  it("doesn't read the note's text when nothing is attached to it", async () => {
    const reads: string[] = [];
    expect(await anchorsBeforeSave(client([], reads), DOC)).toBeNull();
    expect(reads).not.toContain("documents");
  });

  it("moves a thread with its heading, for the version just saved", async () => {
    const before = await anchorsBeforeSave(client([THREAD]), DOC);
    await anchorsAfterSave({ docId: DOC, before, baseVersion: 4, savedVersion: 5, markdown: "# Build\n\n# Test\n\n# Ship" });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("remap_comment_threads", {
      p_document_id: DOC,
      p_version: 5,
      p_changes: [{ id: "t", node_id: "h2", detached: false }],
    });
  });

  it("moves owners and due dates too, even where comments can't be read", async () => {
    const before = await anchorsBeforeSave(client(new Error("no such table"), [], [{ ...THREAD, id: "p" }]), DOC);
    await anchorsAfterSave({ docId: DOC, before, baseVersion: 4, savedVersion: 5, markdown: "# Ship" });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("remap_node_plans", expect.objectContaining({ p_changes: [{ id: "p", node_id: "h0", detached: false }] }));
  });

  it("writes nothing when no heading changed, or nothing was saved", async () => {
    const before = await anchorsBeforeSave(client([THREAD]), DOC);
    await anchorsAfterSave({ docId: DOC, before, baseVersion: 4, savedVersion: 5, markdown: "# Build\n\ntext\n\n# Ship" });
    await anchorsAfterSave({ docId: DOC, before, baseVersion: 4, savedVersion: 4, markdown: "# Ship" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("never fails the save, with the tables missing or the write refused", async () => {
    expect(await anchorsBeforeSave(client(new Error("relation does not exist")), DOC)).toBeNull();
    rpc.mockRejectedValueOnce(new Error("down"));
    const before = await anchorsBeforeSave(client([THREAD]), DOC);
    await expect(anchorsAfterSave({ docId: DOC, before, baseVersion: 4, savedVersion: 5, markdown: "# Ship" })).resolves.toBeUndefined();
  });
});
