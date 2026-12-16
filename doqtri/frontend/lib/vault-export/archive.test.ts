import { createHash } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildVaultArchive } from "./archive";
import { MANIFEST_FILE, type ExportManifest, type ExportNote } from "./manifest";

const note = (title: string, markdown: string, updated_at = "2026-12-02T00:00:00Z"): ExportNote => ({
  id: title,
  title,
  markdown,
  created_at: "2026-12-01T00:00:00Z",
  updated_at,
});

const open = async (notes: ExportNote[]) =>
  unzipSync(
    await buildVaultArchive({ workspace: { id: "w", name: "Acme" }, notes, exportedAt: new Date("2026-12-16T09:30:00Z") }),
  );

describe("buildVaultArchive", () => {
  it("holds every note's exact text, and the manifest", async () => {
    const text = "## Overview\r\n\r\nSee [[Niño]].  \n\n";
    const files = await open([note("Plan", text), note("Niño", "")]);
    expect(Object.keys(files).sort()).toEqual(["Niño.md", "Plan.md", MANIFEST_FILE].sort());
    expect(Buffer.from(files["Plan.md"]).equals(Buffer.from(text, "utf8"))).toBe(true);
    expect(files["Niño.md"]).toHaveLength(0);
  });

  it("has a manifest whose hashes are those of the files beside it", async () => {
    const files = await open([note("a/b", "one"), note("a:b", "two")]);
    const manifest = JSON.parse(strFromU8(files[MANIFEST_FILE])) as ExportManifest;
    expect(manifest.notes).toHaveLength(2);
    for (const entry of manifest.notes) {
      expect(createHash("sha256").update(files[entry.file]).digest("hex")).toBe(entry.sha256);
    }
  });

  it("never lets a title reach outside the folder it is unpacked into", async () => {
    const files = await open([note("../../evil", "x"), note("/abs", "y"), note("__proto__", "z")]);
    expect(Object.keys(files)).toHaveLength(4);
    for (const name of Object.keys(files)) expect(name).not.toMatch(/[/\\]|^\./);
  });

  it("survives a date a zip cannot hold", async () => {
    await expect(open([note("Old", "x", "1970-01-01T00:00:00Z"), note("Odd", "x", "nope")])).resolves.toHaveProperty("Old.md");
  });
});
