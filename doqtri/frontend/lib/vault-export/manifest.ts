import { sha256Hex } from "@/lib/stellar/hash";
import { noteFilenames } from "@/lib/vault-export/filename";

/** A note as the export reads it. */
export type ExportNote = {
  id: string;
  title: string;
  markdown: string;
  created_at: string;
  updated_at: string;
};

/** The manifest's name in the archive. Notes all end in .md, so none can take it. */
export const MANIFEST_FILE = "doqtri-export.json";

export type ExportManifest = {
  format: "doqtri-vault-export";
  formatVersion: 1;
  exportedAt: string;
  workspace: { id: string; name: string };
  notes: {
    /** The document id on the ledger and in the audit page's address, /d/<id>. */
    id: string;
    /** The title as the vault has it; `file` differs where a file system refuses it. */
    title: string;
    file: string;
    /** SHA-256 of the file's bytes: the hash anchoring this text puts on Stellar. */
    sha256: string;
    createdAt: string;
    updatedAt: string;
  }[];
};

/**
 * What the archive holds, in the notes' order. The .md files carry the
 * notes' exact text with nothing added, so that they hash to what is
 * on-chain; everything else about a note goes here.
 */
export async function buildManifest(params: {
  workspace: { id: string; name: string };
  notes: ExportNote[];
  exportedAt: Date;
}): Promise<ExportManifest> {
  const { workspace, notes, exportedAt } = params;
  const files = noteFilenames(notes.map((note) => note.title));
  return {
    format: "doqtri-vault-export",
    formatVersion: 1,
    exportedAt: exportedAt.toISOString(),
    workspace: { id: workspace.id, name: workspace.name },
    notes: await Promise.all(
      notes.map(async (note, i) => ({
        id: note.id,
        title: note.title,
        file: files[i],
        sha256: await sha256Hex(note.markdown),
        createdAt: note.created_at,
        updatedAt: note.updated_at,
      })),
    ),
  };
}
