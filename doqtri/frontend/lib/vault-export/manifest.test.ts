import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildManifest, type ExportNote } from "./manifest";

const note = (id: string, title: string, markdown: string): ExportNote => ({
  id,
  title,
  markdown,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
});

const build = (notes: ExportNote[]) =>
  buildManifest({ workspace: { id: "w", name: "Acme" }, notes, exportedAt: new Date("2026-12-16T09:30:00Z") });

describe("buildManifest", () => {
  it("maps each note to its file, keeping the title the file name could not", async () => {
    const manifest = await build([note("1", "Plan: v1", "## A\n"), note("2", "Pricing", "")]);
    expect(manifest).toMatchObject({
      format: "doqtri-vault-export",
      formatVersion: 1,
      exportedAt: "2026-12-16T09:30:00.000Z",
      workspace: { id: "w", name: "Acme" },
    });
    expect(manifest.notes.map(({ id, title, file }) => ({ id, title, file }))).toEqual([
      { id: "1", title: "Plan: v1", file: "Plan- v1.md" },
      { id: "2", title: "Pricing", file: "Pricing.md" },
    ]);
  });

  it("records the hash anchoring the same text would write", async () => {
    const text = "## Niño\r\n\r\nTrailing spaces  \n";
    const [entry] = (await build([note("1", "A", text)])).notes;
    expect(entry.sha256).toBe(createHash("sha256").update(text, "utf8").digest("hex"));
  });
});
