import { zipSync, type Zippable } from "fflate";
import { buildManifest, MANIFEST_FILE, type ExportNote } from "@/lib/vault-export/manifest";

/** Zip times run from 1980 to 2099; fflate throws outside them. */
function zipTime(iso: string, fallback: Date): Date {
  const at = new Date(iso);
  const year = at.getFullYear();
  return year >= 1981 && year <= 2098 ? at : fallback;
}

/**
 * The workspace's notes as a zip: one .md per note at the root, dated by its
 * last edit, and the manifest. Each .md is the note's stored text byte for
 * byte, with no front matter or heading added: changing a byte would change
 * its hash, and an anchored note's file would stop matching the ledger.
 */
export async function buildVaultArchive(params: {
  workspace: { id: string; name: string };
  notes: ExportNote[];
  exportedAt: Date;
}): Promise<Uint8Array<ArrayBuffer>> {
  const { notes, exportedAt } = params;
  const manifest = await buildManifest(params);
  const encoder = new TextEncoder();
  const files: Zippable = {
    [MANIFEST_FILE]: [encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`), { mtime: exportedAt }],
  };
  notes.forEach((note, i) => {
    files[manifest.notes[i].file] = [encoder.encode(note.markdown), { mtime: zipTime(note.updated_at, exportedAt) }];
  });
  return zipSync(files);
}
