"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useNoteStore } from "@/components/vault/note-store";
import type { SaveState } from "@/components/vault/status-bar";
import { useVaultStatus } from "@/components/vault/vault-status";
import { useActiveWorkspace } from "@/components/vault/workspace-context";
import { NoResponseError } from "@/lib/no-response";
import { fetchVaultExport, saveBlob } from "@/lib/vault-export/client";

const SAVE_WAIT_MS = 5_000;
const SAVE_POLL_MS = 100;

/**
 * Waits for the open note's text to be stored, since the export reads what
 * the server has. False when it is still unsaved after `waitMs`, or its save
 * is failing: the export then goes ahead and says so.
 */
export async function saveSettled(read: () => SaveState, waitMs = SAVE_WAIT_MS): Promise<boolean> {
  const until = Date.now() + waitMs;
  while (read() === "saving" && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, SAVE_POLL_MS));
  }
  const state = read();
  return state === "saved" || state === "idle";
}

export type VaultExportAction = {
  /** The workspace on screen: the one exported. */
  workspaceName: string;
  /** It has no notes, so there is nothing to export. */
  empty: boolean;
  exporting: boolean;
  exportNotes: () => void;
};

/** The shell's one export, for the pages inside it; null outside the vault shell. */
export const VaultExportContext = createContext<VaultExportAction | null>(null);
export const useSharedVaultExport = () => useContext(VaultExportContext);

/**
 * Downloads the workspace on screen as a zip (WP-1.7). The shell holds the
 * one instance and hands it to each place that offers it, so two exports
 * cannot run at once.
 */
export function useVaultExport(noteCount: number): VaultExportAction {
  const { active } = useActiveWorkspace();
  const { saveState } = useVaultStatus();
  const store = useNoteStore();
  // Text a closed note's last save could not store (DOQ-43), or a new note
  // the server does not have yet (DOQ-95).
  const keptText =
    (store?.unsaved.size ?? 0) > 0 || [...(store?.creations.values() ?? [])].some(({ state }) => state === "pending");
  const latest = useRef({ saveState, keptText });
  useEffect(() => {
    latest.current = { saveState, keptText };
  }, [saveState, keptText]);

  const running = useRef(false);
  const [exporting, setExporting] = useState(false);
  const { id, name } = active;

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setExporting(true);
    const toastId = toast.loading(`Exporting ${name}…`);
    try {
      const saved = await saveSettled(() => latest.current.saveState);
      const { blob, filename, noteCount } = await fetchVaultExport({ id, name });
      saveBlob(blob, filename);
      const done = `Exported ${noteCount} ${noteCount === 1 ? "note" : "notes"}`;
      if (saved && !latest.current.keptText) toast.success(done, { id: toastId });
      else toast.warning(`${done}, but some of your latest edits aren't saved yet, so they're not in the file.`, { id: toastId });
    } catch (error) {
      const message =
        error instanceof NoResponseError
          ? "Could not reach doqtri, so your notes weren't exported. Try again."
          : error instanceof Error
            ? error.message
            : "Could not export notes";
      toast.error(message, { id: toastId });
    } finally {
      running.current = false;
      setExporting(false);
    }
  }, [id, name]);

  const exportNotes = useCallback(() => void run(), [run]);
  const empty = noteCount === 0;
  return useMemo(
    () => ({ workspaceName: name, empty, exporting, exportNotes }),
    [name, empty, exporting, exportNotes],
  );
}
