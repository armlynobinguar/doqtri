import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { loadExportNotes } from "./load";

type Row = { id: string; title: string; workspace_id: string };

/** The documents table, answering at most `cap` rows however many are asked for. */
function table(rows: Row[], options: { cap?: number; error?: string; afterPage?: (rows: Row[]) => void } = {}) {
  const requests: string[] = [];
  const client = {
    from: () => {
      let workspace = "";
      let after = "";
      const query = {
        select: () => query,
        eq: (_column: string, value: string) => ((workspace = value), query),
        gt: (_column: string, value: string) => ((after = value), query),
        order: () => query,
        limit: async (count: number) => {
          requests.push(after);
          if (options.error) return { data: null, error: { message: options.error } };
          const data = rows
            .filter((row) => row.workspace_id === workspace && row.id > after)
            .sort((a, b) => (a.id < b.id ? -1 : 1))
            .slice(0, Math.min(count, options.cap ?? 1000));
          options.afterPage?.(rows);
          return { data, error: null };
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { client, requests };
}

const rows = (count: number, workspace_id = "w"): Row[] =>
  Array.from({ length: count }, (_, i) => {
    const id = String(i).padStart(5, "0");
    return { id, title: `Note ${String(count - i).padStart(5, "0")}`, workspace_id };
  });

describe("loadExportNotes", () => {
  it("reads past one page, and lists the notes by title", async () => {
    const notes = await loadExportNotes(table(rows(450)).client, "w");
    expect(new Set(notes.map((note) => note.id)).size).toBe(450);
    expect(notes[0].title).toBe("Note 00001");
    expect(notes.at(-1)?.title).toBe("Note 00450");
  });

  it("misses nothing when the API caps answers below a page", async () => {
    expect(await loadExportNotes(table(rows(120), { cap: 50 }).client, "w")).toHaveLength(120);
  });

  it("skips no note when one it already read is deleted midway", async () => {
    const all = rows(300);
    const { client } = table(all, { afterPage: (live) => void (live[0]?.id === "00000" && live.shift()) });
    expect(await loadExportNotes(client, "w")).toHaveLength(300);
  });

  it("reads only the workspace asked for", async () => {
    const other = rows(3, "x").map((row) => ({ ...row, id: `x${row.id}` }));
    expect(await loadExportNotes(table([...rows(2), ...other]).client, "w")).toHaveLength(2);
    expect(await loadExportNotes(table([]).client, "w")).toEqual([]);
  });

  it("throws rather than return part of the vault", async () => {
    await expect(loadExportNotes(table(rows(2), { error: "down" }).client, "w")).rejects.toThrow("down");
  });
});
