"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { EditorPane } from "@/components/vault/editor-pane";
import { RightPanel } from "@/components/vault/right-panel";
import { RegenerateDialog } from "@/components/vault/regenerate-dialog";
import { ShipPanel } from "@/components/vault/ship-panel";
import { SparklesIcon } from "lucide-react";
import { useIsCompactVault } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { useVaultStatus } from "@/components/vault/vault-status";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useNavigate } from "@/components/vault/navigation";
import { resolveLinkTitle } from "@/lib/wikilinks";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { createNoteSaver } from "@/lib/note-saver";
import { autoRetries, guardUnload, scheduleRetry } from "@/lib/save-retry";
import { useDocLock } from "@/hooks/use-doc-lock";
import { EditLockBanner } from "@/components/vault/edit-lock-banner";
import { EDITING_ELSEWHERE, editingMessage } from "@/lib/doc-lock";
import { useNoteTitle, useOverlaidNotes, useRenameNote } from "@/components/vault/note-overlay";
import { useMindmapRebuild } from "@/components/vault/use-mindmap-rebuild";
import type { Doc } from "@/lib/types";
import type { EditorStats } from "@/lib/text-stats";

const SETTLE_MS = 700;

/** The phone layout's views, in place of the desktop's side-by-side panes. */
type MobileView = "note" | "map" | "ship";

const MOBILE_VIEWS: { id: MobileView; label: string }[] = [
  { id: "note", label: "Note" },
  { id: "map", label: "Map" },
  { id: "ship", label: "Ship" },
];

/**
 * Owns the markdown for the active note. The markdown is the single source of
 * truth: the editor writes it, Supabase persists it, and both the graph and
 * the mindmap are derived from it — nothing else is stored.
 *
 * Mounted with `key={active.id}` by the page, so navigating between notes
 * remounts rather than reconciling stale editor state.
 *
 * Edits are locked (WP-1.6, D-17): the first keystroke takes the note's edit
 * lock, and every save goes through /api/notes/[id] with the version the text
 * is based on. While someone else holds the lock the editor is read-only,
 * names them, and loads their text whenever its version moves on; an admin
 * may take the lock over. The lock belongs to this editor's edit session, so
 * a second tab of the same user is read-only too, with "Edit here". A save
 * the server refuses as stale is never retried over the newer text: the
 * editor stops and offers a reload, and nothing reloads on its own while
 * that offer stands, so the unsaved text stays put to be copied.
 *
 * Titles (this note's, and every other note's for the graph, backlinks and
 * [[wikilinks]]) are read through the vault's pending renames and deletes,
 * so a rename shows here in the same frame as in the explorer. The title is
 * not in the text (D-121): the title bar above the editor renames the note
 * through the explorer's own rename, and nothing here writes the text for it.
 */
export function DocWorkspace({
  docs: serverDocs,
  active,
}: {
  docs: Doc[];
  active: Doc;
}) {
  const router = useRouter();
  const docs = useOverlaidNotes(serverDocs);
  // Through the vault's pending renames (DOQ-32), so a rename from the
  // explorer or the title bar shows here in the same frame.
  const title = useNoteTitle(active.id, active.title);
  const renameNote = useRenameNote();
  // One concept map for the note, shown by the right panel and the live
  // mindmap beside the editor alike: a rebuild from either shows in both.
  const concept = useMindmapRebuild({
    docId: active.id,
    stored: active.mindmap ?? null,
    stale: active.mindmapStale ?? false,
  });
  const { setWordCount, setSaveState, setRetrySave, setEditorStats } = useVaultStatus();

  const [markdown, setMarkdown] = useState(active.markdown);
  const [regenerateOpen, setRegenerateOpen] = useState(false);
  const isMobile = useIsCompactVault();
  const [mobileView, setMobileView] = useState<MobileView>("note");
  // A save was refused because someone else saved since this copy loaded.
  const [conflict, setConflict] = useState(false);
  // Read by the lock callbacks, which outlive a render.
  const conflictRef = useRef(conflict);
  useEffect(() => {
    conflictRef.current = conflict;
  }, [conflict]);
  const markdownRef = useRef(markdown);

  const { lock, controller } = useDocLock(active.id);

  // The page remounts this per note, so the saver never outlives its row.
  // Its writes hold the lock and send the version the text is based on.
  const [saver] = useState(() =>
    createNoteSaver({
      docId: active.id,
      markdown: active.markdown,
      version: active.version ?? 1,
      lock: controller,
      onConflict: () => setConflict(true),
    }),
  );
  const saves = saver.queue;
  // Saves failed in a row; while above 0 the latest text is retried (DOQ-72).
  const [failures, setFailures] = useState(0);
  // The last failure's HTTP status, absent when the request got no answer.
  const failedStatus = useRef<number | undefined>(undefined);
  const noteFailure = useCallback((e: unknown) => {
    failedStatus.current = (e as { status?: number } | null)?.status;
    setFailures((n) => n + 1);
  }, []);
  // False once this note is left: a save still in flight must not write the
  // vault-wide status, which by then belongs to the next note.
  const alive = useRef(true);

  /** Replaces the editor's text with the stored note and its version. */
  const reloadLatest = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    const { data, error } = await supabase
      .from("documents")
      .select("markdown, version")
      .eq("id", active.id)
      .maybeSingle();
    if (error || !data) {
      toast.error("Could not load the latest version of this note");
      return;
    }
    saver.setVersion(Number(data.version));
    saves.markSaved(data.markdown);
    markdownRef.current = data.markdown;
    setMarkdown(data.markdown);
    setConflict(false);
    setFailures(0);
    setSaveState("saved");
  }, [active.id, saver, saves, setSaveState]);

  useEffect(() => {
    controller.setHandlers({
      onStatus: (status) => {
        if (status.version === saver.version) return;
        // The conflict banner asked the user to copy their text first; only
        // its Reload button replaces it.
        if (conflictRef.current) return;
        // Someone else's save moved the note on. Load it, unless this user
        // holds the lock with edits not yet saved: those are theirs, and
        // the version check refuses their save if it would overwrite.
        if (status.mine && markdownRef.current !== saves.saved) return;
        void reloadLatest();
      },
      onLost: (status) => {
        const who = status.mineElsewhere ? EDITING_ELSEWHERE : editingMessage(status.holderName);
        toast.info(`${who} now. This copy is read-only.`);
        if (!conflictRef.current) void reloadLatest();
      },
    });
  }, [controller, reloadLatest, saver, saves]);

  const readOnly =
    conflict ||
    !lock.canEdit ||
    lock.phase === "loading" ||
    lock.phase === "other" ||
    lock.phase === "elsewhere";
  // Read-only only because the lock's status has not arrived yet (DOQ-17):
  // the editor keeps its caret so typing works the moment it does.
  const lockPending = lock.phase === "loading" && !conflict;

  /** The editor's onChange: the first edit takes the lock. */
  const handleChange = useCallback(
    (next: string) => {
      markdownRef.current = next;
      setMarkdown(next);
      void controller.noteEdit().then((held) => {
        // Lost the race for a free lock: drop the keystroke for their text.
        const { phase } = controller.getState();
        if (!held && (phase === "other" || phase === "elsewhere")) void reloadLatest();
      });
    },
    [controller, reloadLatest],
  );

  const handleTakeOver = useCallback(async () => {
    if (await controller.takeOver()) {
      // Nobody else can save now, so the text loaded here is the latest.
      await reloadLatest();
      toast.success("You are editing this note now");
    } else {
      toast.error(controller.getState().error ?? "Could not take over this note");
    }
  }, [controller, reloadLatest]);

  const lockBanner = (
    <EditLockBanner
      lock={lock}
      conflict={conflict}
      markdown={markdown}
      onTakeOver={() => void handleTakeOver()}
      onReload={() => void reloadLatest()}
    />
  );

  // Keeps the Supabase write and the force simulation off the keystroke path.
  const settled = useDebouncedValue(markdown, SETTLE_MS);

  // The status bar's counts come from the editor, which has the note's
  // parse tree already (lib/text-stats.ts); a same-number word count
  // re-renders nothing.
  const handleStats = useCallback(
    (stats: EditorStats) => {
      setEditorStats(stats);
      setWordCount(stats.words);
    },
    [setEditorStats, setWordCount],
  );

  useEffect(() => {
    markdownRef.current = markdown;
    if (markdown !== saves.saved) setSaveState("saving");
  }, [markdown, saves, setSaveState]);

  // Clear the shared status when leaving the note.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      setWordCount(undefined);
      setSaveState("idle");
      setEditorStats(undefined);
    };
  }, [setWordCount, setSaveState, setEditorStats]);

  useEffect(() => {
    if (settled === saves.saved) return;
    // A read-only copy has nothing of its own to save; a keystroke that lost
    // the race for the lock is about to be replaced by the holder's text.
    if (readOnly) return;

    let cancelled = false;

    saves.save(settled).then(
      () => {
        if (cancelled) return;
        setFailures(0);
        setSaveState("saved");
      },
      (e: unknown) => {
        if (cancelled) return;
        noteFailure(e);
        setSaveState("error");
        toast.error(e instanceof Error ? e.message : "Could not save");
      },
    );

    return () => {
      cancelled = true;
    };
  }, [settled, saves, setSaveState, readOnly, noteFailure]);

  /**
   * Writes the editor's text now instead of waiting for the debounce, and
   * returns exactly what was stored — the ship panel hashes that, so the
   * on-chain hash always matches a row Supabase actually holds.
   */
  const saveNow = useCallback(async () => {
    const text = markdownRef.current;
    try {
      await saves.save(text);
    } catch (e) {
      if (alive.current) {
        noteFailure(e);
        setSaveState("error");
      }
      throw e;
    }
    if (!alive.current) return text;
    setFailures(0);
    setSaveState(markdownRef.current === text ? "saved" : "saving");
    return text;
  }, [saves, setSaveState, noteFailure]);

  // A failed save is retried with backoff and when the browser is back
  // online, and the status bar offers Retry. saveNow writes the latest text,
  // never the text that failed. A read-only copy never saves; a refusal
  // such as 401 is not retried on its own, but Retry stays offered.
  useEffect(() => {
    if (failures === 0 || readOnly) return;
    const retry = () => void saveNow().catch(() => {});
    setRetrySave(retry);
    const cancel = autoRetries(readOnly, failedStatus.current) ? scheduleRetry(failures, retry) : undefined;
    return () => {
      cancel?.();
      setRetrySave(null);
    };
  }, [failures, readOnly, saveNow, setRetrySave]);

  // Closing or reloading the tab with text not yet stored asks first.
  useEffect(() => guardUnload(() => markdownRef.current !== saves.saved), [saves]);

  /** The title bar's rename: the explorer's, for this note (D-121). */
  const renameHere = useCallback(
    (next: string) => renameNote?.({ id: active.id, title }, next),
    [renameNote, active.id, title],
  );

  /**
   * The graph reads the settled text so the simulation is not restarted on
   * every keystroke. The mindmap reads the live text — it is cheap DOM and
   * benefits from immediate feedback.
   */
  const docsForGraph = useMemo(
    () =>
      docs.map((doc) =>
        doc.id === active.id ? { ...doc, markdown: settled } : doc,
      ),
    [docs, active.id, settled],
  );

  // A followed [[link]] opens the note it names, as the graph would. A ghost
  // link names no note, and does nothing.
  const navigate = useNavigate();
  const openNote = useCallback(
    (title: string) => {
      const target = resolveLinkTitle(docs, title);
      if (target && target.id !== active.id) navigate(`/vault/${target.id}`);
    },
    [docs, active.id, navigate],
  );

  // Every other note, offered by the editor's `[[` autocomplete.
  const linkTitles = useMemo(
    () => docs.filter((doc) => doc.id !== active.id).map((doc) => doc.title),
    [docs, active.id],
  );

  // The regenerate toast's Undo acts on this note's lock and saver, so it
  // goes when the note does, and is never made after it has gone.
  const undoToast = useRef<string | number | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    // Set here too: Strict Mode runs this cleanup once on mount.
    alive.current = true;
    return () => {
      alive.current = false;
      if (undoToast.current !== undefined) toast.dismiss(undoToast.current);
    };
  }, []);

  const handleRegenerate = useCallback(async () => {
    // Regenerating rewrites the note: it needs the lock, and the model must
    // see what the editor shows, so pending edits are saved first. ensure()
    // also counts as activity, so the idle timer does not let the lock go
    // while the model runs; the route renews it on the server.
    if (!(await controller.ensure())) {
      const { phase, holderName } = controller.getState();
      toast.error(phase === "elsewhere" ? EDITING_ELSEWHERE : editingMessage(holderName));
      return;
    }
    let previous: string;
    try {
      previous = await saveNow();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save before regenerating");
      return;
    }

    const res = await fetch("/api/regenerate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: active.id, session: controller.session }),
    });

    const payload: unknown = await res.json().catch(() => null);

    if (!res.ok) {
      const message =
        payload && typeof payload === "object" && "error" in payload
          ? String((payload as { error: unknown }).error)
          : `Regenerate failed (${res.status})`;
      toast.error(message);
      return;
    }

    const next =
      payload && typeof payload === "object" && "markdown" in payload
        ? String((payload as { markdown: unknown }).markdown)
        : null;

    if (next === null) {
      toast.error("Regenerate returned no markdown");
      return;
    }

    // The route already wrote this row, so adopt it as the saved baseline
    // rather than letting the debounced effect write it straight back.
    const nextVersion =
      payload && typeof payload === "object" && "version" in payload
        ? Number((payload as { version: unknown }).version)
        : NaN;
    if (Number.isSafeInteger(nextVersion)) saver.setVersion(nextVersion);
    saves.markSaved(next);
    markdownRef.current = next;
    setMarkdown(next);
    setSaveState("saved");
    if (!alive.current) return;
    // Undo puts the previous text back as an edit and saves it at once: an
    // Undo inside the debounce leaves the settled text unchanged, so the
    // debounced save would never fire. A copy that can no longer edit says so.
    undoToast.current = toast.success("Note regenerated", {
      duration: 10_000,
      action: {
        label: "Undo",
        onClick: async () => {
          undoToast.current = undefined;
          // Any text since the regenerate (an edit, or another tab's save
          // loaded here) is newer than `previous`; Undo must not overwrite it.
          const changed = () => markdownRef.current !== next;
          const refuseChanged = () => toast.error("The note changed after the regenerate, so it can't be undone.");
          if (changed()) return void refuseChanged();
          if (conflictRef.current || !(await controller.ensure())) {
            const { phase, holderName } = controller.getState();
            toast.error(
              conflictRef.current
                ? "This note changed elsewhere, so the regenerate can't be undone here."
                : phase === "elsewhere"
                  ? EDITING_ELSEWHERE
                  : editingMessage(holderName),
            );
            return;
          }
          // Taking the lock may have loaded someone else's save.
          if (changed()) return void refuseChanged();
          handleChange(previous);
          saveNow().catch((e: unknown) => toast.error(e instanceof Error ? e.message : "Could not save"));
        },
      },
    });
    router.refresh();
  }, [active.id, controller, handleChange, router, saveNow, saver, saves, setSaveState]);

  const regenerateDialog = (
    <RegenerateDialog
      open={regenerateOpen}
      onOpenChange={setRegenerateOpen}
      onConfirm={handleRegenerate}
    />
  );

  if (isMobile) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="border-border bg-background flex h-12 shrink-0 items-center gap-2 border-b px-2">
          <div
            role="tablist"
            aria-label="Note views"
            className="grid h-9 flex-1 grid-cols-3 rounded-xl border border-[var(--glass-lo)] bg-black/30 p-[3px] sm:max-w-sm"
          >
            {MOBILE_VIEWS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={mobileView === id}
                onClick={() => setMobileView(id)}
                className={cn(
                  "focus-visible:ring-ring rounded-[9px] border text-[13px] font-medium transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                  mobileView === id
                    ? "text-foreground border-[var(--glass-lo)] bg-[var(--glass-strong)] shadow-[inset_0_1px_0_0_var(--glass-hi)]"
                    : "text-muted-foreground border-transparent active:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label="Regenerate with AI"
            onClick={() => setRegenerateOpen(true)}
            // The muted lavender is reserved for AI-driven affordances.
            className="icon-tile text-accent focus-visible:ring-ring ml-auto size-9 transition-colors active:bg-[var(--glass-strong)] focus-visible:ring-1 focus-visible:outline-hidden"
          >
            <SparklesIcon className="size-[18px]" strokeWidth={1.5} />
          </button>
        </div>

        {/*
          The editor stays mounted while hidden so switching views keeps its
          caret and scroll; the graph is unmounted so its simulation stops.
        */}
        <div className={cn("min-h-0 flex-1", mobileView !== "note" && "hidden")}>
          <EditorPane
            compact
            title={title}
            onRename={renameNote ? renameHere : undefined}
            concept={concept}
            markdown={markdown}
            onChange={handleChange}
            onRegenerate={() => setRegenerateOpen(true)}
            linkTitles={linkTitles}
            readOnly={readOnly}
            pending={lockPending}
            onOpenNote={openNote}
            onStats={handleStats}
            banner={lockBanner}
          />
        </div>
        {mobileView === "map" && (
          <div className="min-h-0 flex-1">
            <RightPanel
              docs={docsForGraph}
              activeId={active.id}
              title={title}
              markdown={markdown}
              concept={concept}
              onSave={saveNow}
              showShip={false}
            />
          </div>
        )}
        {mobileView === "ship" && (
          <div className="bg-sidebar min-h-0 flex-1 overflow-y-auto [&>*:first-child]:border-t-0">
            <ShipPanel docId={active.id} title={title} markdown={markdown} onSave={saveNow} />
          </div>
        )}

        {regenerateDialog}
      </div>
    );
  }

  return (
    <>
      <ResizablePanelGroup orientation="horizontal" className="min-h-0">
        <ResizablePanel id="editor" minSize={320} className="flex min-h-0 flex-col">
          <EditorPane
            title={title}
            onRename={renameNote ? renameHere : undefined}
            concept={concept}
            markdown={markdown}
            onChange={handleChange}
            onRegenerate={() => setRegenerateOpen(true)}
            linkTitles={linkTitles}
            readOnly={readOnly}
            pending={lockPending}
            onOpenNote={openNote}
            onStats={handleStats}
            banner={lockBanner}
          />
        </ResizablePanel>

        <ResizableHandle className="hover:bg-foreground/25 transition-colors" />

        <ResizablePanel
          id="right"
          defaultSize={250}
          minSize={200}
          maxSize={460}
          className="min-h-0"
        >
          <RightPanel
            docs={docsForGraph}
            activeId={active.id}
            title={title}
            markdown={markdown}
            concept={concept}
            onSave={saveNow}
          />
        </ResizablePanel>
      </ResizablePanelGroup>

      {regenerateDialog}
    </>
  );
}
