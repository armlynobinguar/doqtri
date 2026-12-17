"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSelectedLayoutSegments } from "next/navigation";
import { toast } from "sonner";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Ribbon, ribbonRouteAction, type RibbonAction } from "@/components/vault/ribbon";
import { FileExplorer } from "@/components/vault/file-explorer";
import { StatusBar } from "@/components/vault/status-bar";
import { QuickSwitcher } from "@/components/vault/quick-switcher";
import { UploadDialog, type RetryTarget } from "@/components/vault/upload-dialog";
import { DeleteNoteDialog } from "@/components/vault/delete-note-dialog";
import { RenameNoteDialog } from "@/components/vault/rename-note-dialog";
import { SettingsDialog } from "@/components/vault/settings-dialog";
import type { AccountPage } from "@/components/vault/account-menu";
import type { NoteTemplate } from "@/lib/templates";
import { planNotes } from "@/lib/template-notes";
import { MobileTabBar, MobileTopBar } from "@/components/vault/mobile-chrome";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useIsCompactVault } from "@/hooks/use-mobile";
import { WalletProvider } from "@/components/vault/wallet-provider";
import { LegalLiveProvider } from "@/components/legal/legal-live";
import { LegalUpdateNotice } from "@/components/legal/legal-update-notice";
import { WalletSetupDialog } from "@/components/vault/wallet-setup-dialog";
import {
  VaultStatusProvider,
  useVaultStatus,
} from "@/components/vault/vault-status";
import { deleteNote, DeleteNoteError } from "@/lib/delete-note";
import { renameNote } from "@/lib/rename-note";
import { isNoAnswer, NoResponseError, REQUEST_TIMEOUT_MS } from "@/lib/no-response";
import { notePathId } from "@/lib/note-store";
import { renameRefusal } from "@/lib/title";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { anchoredDocIds, onAnchored } from "@/lib/stellar/anchored";
import type { FailedImport, NoteSummary, VaultIdentity } from "@/lib/types";
import type { WorkspaceChoice } from "@/lib/workspace-scope";
import { ActiveWorkspaceProvider, useActiveWorkspace } from "@/components/vault/workspace-context";
import { WorkspaceSwitcher } from "@/components/vault/workspace-switcher";
import { VaultExportContext, useVaultExport } from "@/components/vault/use-vault-export";
import { vaultShortcut } from "@/lib/vault-shortcuts";
import {
  NavigationOverlay,
  NavigationProvider,
  useNavigate,
  useNavigationStatus,
} from "@/components/vault/navigation";
import { NoteStoreProvider, useNoteStore, useOpenNote, useShownNoteId } from "@/components/vault/note-store";
import { NoteHost } from "@/components/vault/note-host";
import { CreateNoteProvider, useCreateNotes } from "@/components/vault/use-create-notes";
import {
  NoteOverlayProvider,
  RenameNoteProvider,
  VaultRefreshProvider,
  isNotePending,
  overlayNotes,
  useNoteOverlayState,
  useVaultRefresh,
  NoteChangePendingError,
  type RenameNote,
} from "@/components/vault/note-overlay";

export function VaultShell({
  notes,
  failedImports,
  identity,
  isAdmin,
  legalLive,
  referralsLive = false,
  workspace,
  workspaces,
  children,
}: {
  /** The active workspace's notes: the only ones the vault lists (WP-1.7). */
  notes: NoteSummary[];
  failedImports: FailedImport[];
  identity: VaultIdentity;
  /** Staff (DOQTRI_ADMINS) get a ribbon shortcut to the review screens. */
  isAdmin: boolean;
  /** The legal pages are live (lib/legal.ts): shows their notice and links. */
  legalLive: boolean;
  /** The referral dashboard exists: the same gate as the legal pages (lib/legal.ts). */
  referralsLive?: boolean;
  /** The workspace the vault shows, resolved on the server. */
  workspace: WorkspaceChoice;
  /** Every workspace the user belongs to, for the switcher. */
  workspaces: WorkspaceChoice[];
  children: React.ReactNode;
}) {
  return (
    <VaultRefreshProvider>
      <LegalLiveProvider value={legalLive}>
        <WalletProvider identity={identity}>
          <VaultStatusProvider>
            <NavigationProvider>
              <ActiveWorkspaceProvider active={workspace} workspaces={workspaces}>
                <NoteStoreProvider workspaceId={workspace.id}>
                  <VaultShellInner
                    notes={notes}
                    failedImports={failedImports}
                    identity={identity}
                    isAdmin={isAdmin}
                    referralsLive={referralsLive}
                  >
                    {children}
                  </VaultShellInner>
                </NoteStoreProvider>
              </ActiveWorkspaceProvider>
              <WalletSetupDialog />
            </NavigationProvider>
          </VaultStatusProvider>
        </WalletProvider>
      </LegalLiveProvider>
    </VaultRefreshProvider>
  );
}

function VaultShellInner({
  notes,
  failedImports,
  identity,
  isAdmin,
  referralsLive,
  children,
}: {
  notes: NoteSummary[];
  failedImports: FailedImport[];
  identity: VaultIdentity;
  /** Staff (DOQTRI_ADMINS) get a ribbon shortcut to the review screens. */
  isAdmin: boolean;
  referralsLive: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const navigate = useNavigate();
  const { navigating, isNavigating } = useNavigationStatus();
  const { wordCount, saveState, retrySave } = useVaultStatus();
  const { active: workspace, canCreate } = useActiveWorkspace();
  // The vault's copy of the notes, which the note host shows (DOQ-43).
  const noteStore = useNoteStore();
  const noteDeleted = noteStore?.deleted;
  const noteRenamed = noteStore?.renamed;
  const creationOf = noteStore?.creation;
  const shownNoteId = useShownNoteId();

  const isMobile = useIsCompactVault();
  const [explorerOpen, setExplorerOpen] = useState(true);
  // The explorer's home on a phone, where there is no room to dock it.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [retryTarget, setRetryTarget] = useState<RetryTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ribbonActive, setRibbonActive] = useState<RibbonAction>("files");
  // Null until the ledger answers, or if it cannot: the explorer then lists
  // notes in one group instead of guessing which are on-chain.
  const [anchored, setAnchored] = useState<ReadonlySet<string> | null>(null);
  const [pendingDelete, setPendingDelete] = useState<NoteSummary | null>(null);
  // `draft` is the title typed last time, when a refused rename is retried.
  const [pendingRename, setPendingRename] = useState<{ note: NoteSummary; draft?: string } | null>(null);

  // Renames, deletes and dismissals show at once and hold until the server's
  // data catches up; see note-overlay.tsx. Everything below that lists notes
  // reads the overlaid list, and the pages under `children` read the same
  // overlay from context.
  const page = ["/vault", ...useSelectedLayoutSegments()].join("/");
  const refresh = useCallback(
    (withPush: boolean) => {
      // A new note opened over a page leaves the router on that page's route
      // (DOQ-95). Refreshed from there, the page would never load again in
      // Next's back/forward cache, so the router goes to the note's own first.
      const path = window.location.pathname;
      if (!withPush && notePathId(path) && !notePathId(page)) router.replace(path, { scroll: false });
      router.refresh();
    },
    [page, router],
  );
  // Nor may a refresh ask for a note the server does not have yet (DOQ-95).
  const creating = noteStore?.creating;
  const holdRefresh = useCallback(() => isNavigating() || creating?.() === true, [creating, isNavigating]);
  const requestRefresh = useVaultRefresh();
  const { overlay, run } = useNoteOverlayState({
    notes,
    failedImports,
    location: pathname,
    navigating,
    isNavigating: holdRefresh,
    refresh,
    onRefresh: noteStore?.onRefresh,
    workspaceId: workspace.id,
  });
  // `refresh` corrects only the history entry it runs on. A new note left before
  // then, and come back to, still has the route of the page underneath, so ask
  // again. This cannot loop: it runs when the URL or the router's page changes,
  // and the refresh makes that page the note's own.
  useEffect(() => {
    const id = notePathId(pathname);
    if (!id || notePathId(page)) return;
    // A note being made gets its refresh when it exists; a refused one has no route.
    const state = creationOf?.(id)?.state;
    if (state !== "pending" && state !== "refused") requestRefresh();
  }, [pathname, page, creationOf, requestRefresh]);
  const shownNotes = useMemo<NoteSummary[]>(() => overlayNotes(notes, overlay), [notes, overlay]);
  const vaultExport = useVaultExport(shownNotes.length);
  const shownImports = useMemo(
    () => failedImports.filter((item) => !overlay.dismissed.has(item.id)),
    [failedImports, overlay],
  );
  // For toast actions, which run long after the render that made them.
  const latest = useRef({ overlay, shownNotes });
  useEffect(() => {
    latest.current = { overlay, shownNotes };
  }, [overlay, shownNotes]);

  // The shell lives in the layout, so the active note comes from the URL
  // rather than from props. `/vault/mindmap`, `/vault/graph` and
  // `/vault/templates` are vault-wide views, not notes, and so is
  // `/vault/referrals` when it exists; `/vault/profile` and
  // `/vault/earnings` and `/vault/workspace/members` are account pages, not
  // notes either.
  const segment = pathname.startsWith("/vault/")
    ? pathname.split("/")[2] || undefined
    : undefined;
  const routeAction = ribbonRouteAction(segment, referralsLive);
  const accountPage = segment === "profile" || segment === "earnings" || segment === "workspace";
  const currentAccountPage: AccountPage | undefined =
    segment === "profile" ? "profile" : segment === "workspace" ? "members" : undefined;
  // A note opened on the client shows before the router reports its URL.
  const activeId = shownNoteId ?? (routeAction || accountPage ? undefined : segment);

  // What the mobile top bar calls the current pane. The desktop layout has no
  // equivalent: there the explorer's highlight and the tab strip say it.
  const mobileTitle =
    routeAction === "graph"
      ? "Graph view"
      : routeAction === "mindmap"
        ? "Global mindmap"
        : routeAction === "templates"
          ? "Templates"
          : routeAction === "referrals"
            ? "Referrals"
            : segment === "profile"
              ? "Profile"
              : segment === "workspace"
                ? "Members"
                : // With no note open, the phone says which workspace it is showing.
                  (shownNotes.find((note) => note.id === activeId)?.title ?? workspace.name);

  // Whether a note is anchored decides whether it can be deleted at all, and
  // only the ledger knows. One batched read covers the whole vault; the string
  // key keeps it from re-running when the layout hands back an equal list.
  const noteIdKey = notes.map((note) => note.id).join(",");
  // Notes a confirmed write anchored in this tab. A batched read that started
  // before the write lands without them, so they are added back to it.
  const anchoredHere = useRef(new Set<string>());
  useEffect(() => {
    const ids = noteIdKey ? noteIdKey.split(",") : [];
    let cancelled = false;
    void (async () => {
      try {
        // An empty vault resolves to an empty set without touching the RPC.
        const found = await anchoredDocIds(ids);
        for (const id of anchoredHere.current) if (ids.includes(id)) found.add(id);
        if (!cancelled) setAnchored(found);
      } catch {
        // Ledger unreachable: leave the rows deletable rather than locking the
        // vault. /api/notes/[id] re-checks and refuses with the real reason.
        if (!cancelled) setAnchored(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [noteIdKey]);

  // Anchoring a note leaves the note list as it was, so the read above never
  // re-runs for it. A confirmed write moves the row into "On-chain" at once; a
  // pending one (DOQ-5) is re-read from the ledger until it lands.
  useEffect(() => {
    let disposed = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const add = (docId: string) => {
      if (disposed) return;
      anchoredHere.current.add(docId);
      // Null means the ledger could not be read: one known row would make every
      // other note look off-chain, so the list stays whole.
      setAnchored((prev) => (prev == null || prev.has(docId) ? prev : new Set(prev).add(docId)));
    };
    const recheck = (docId: string, delays: number[]) => {
      const [delay, ...rest] = delays;
      if (disposed || delay === undefined) return;
      const timer = setTimeout(() => {
        timers.delete(timer);
        anchoredDocIds([docId])
          .then((found) => (found.has(docId) ? add(docId) : recheck(docId, rest)))
          .catch(() => recheck(docId, rest));
      }, delay);
      timers.add(timer);
    };
    const unsubscribe = onAnchored(({ docId, pending }) => {
      if (pending) recheck(docId, [5_000, 15_000, 45_000]);
      else add(docId);
    });
    return () => {
      disposed = true;
      unsubscribe();
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);

  const showNote = useOpenNote();
  const handleDeleteNote = useCallback(
    (note: NoteSummary) => {
      const wasOpen = activeId === note.id;
      // Leaving the note has to be undone by hand if the delete is refused.
      const reopen = wasOpen
        ? { action: { label: "Open note", onClick: () => showNote(note.id) } }
        : undefined;
      // The request runs outside any transition, so this commits at once.
      if (wasOpen) navigate("/vault");
      run(
        { kind: "delete", id: note.id },
        async () => {
          const { purgedUploads } = await deleteNote(note.id);
          noteDeleted?.(note.id);
          toast.success(
            purgedUploads > 0
              ? `Deleted “${note.title}” and its archived original`
              : `Deleted “${note.title}”`,
          );
        },
        (error) => {
          // The ledger moved since the explorer last looked — show the chain
          // icon on that row now, so the refusal is not a dead end.
          if (error instanceof DeleteNoteError && error.code === "ANCHORED") {
            anchoredHere.current.add(note.id);
            setAnchored((prev) => new Set(prev ?? []).add(note.id));
          }
          if (error instanceof NoResponseError) {
            toast.warning(`Could not reach doqtri, so “${note.title}” may not have been deleted.`, reopen);
            return;
          }
          toast.error(error instanceof Error ? error.message : "Could not delete note", reopen);
        },
      );
    },
    [activeId, navigate, noteDeleted, run, showNote],
  );

  // A title another note already has, or one that is not one line, is
  // refused here, before any request, with the route's own rules and
  // wording; the dialog and the title bar show the throw beside the field. Anything the server refuses later comes back as a toast, since
  // the dialog has closed by then. The open note's title bar renames through
  // this too (D-121), so its rename shows everywhere the same way. Only the
  // title changes: the note's text, open in an editor or not, is left alone.
  const handleRenameNote = useCallback<RenameNote>(
    (note, title) => {
      // A note the server does not have yet (DOQ-95) is renamed once it does,
      // to the last title typed; one it refused keeps the title for Retry.
      const creation = creationOf?.(note.id);
      if (creation?.state === "refused") {
        creation.title = title;
        return;
      }
      const waiting = creation?.state === "pending" ? creation : null;
      // One change per note at a time: the explorer's row waits for it, and so
      // must the title bar, or two renames could land in either order.
      const { titles, deleted } = latest.current.overlay;
      if (!waiting && (titles.has(note.id) || deleted.has(note.id))) {
        throw new NoteChangePendingError(`“${note.title}” is still being changed. Try again in a moment.`);
      }
      const others = shownNotes.filter((other) => other.id !== note.id).map((other) => other.title);
      const refused = renameRefusal(title, others);
      if (refused) throw new Error(refused);
      if (waiting) waiting.title = title;

      const retry = {
        action: {
          label: "Retry",
          onClick: () => {
            // Read now, not when the toast was made: the note may have been
            // renamed, deleted or be mid-change since.
            const current = latest.current.shownNotes.find((other) => other.id === note.id);
            if (!current) {
              toast.info("That note has been deleted since.");
              return;
            }
            if (isNotePending(latest.current.overlay, note.id)) {
              toast.info(`“${current.title}” is still being changed. Try again in a moment.`);
              return;
            }
            setPendingRename({ note: current, draft: title });
          },
        },
      };
      run(
        { kind: "rename", id: note.id, title, previousTitle: note.title },
        async () => {
          if (waiting && !(await waiting.done)) throw new Error("The note was not created");
          if (waiting && waiting.title !== title) return;
          // Only the title changes (D-121); the vault's copy takes it (DOQ-43).
          noteRenamed?.(note.id, await renameNote(note.id, title));
        },
        (error) => {
          // The create's own toast says so, and Retry has the title.
          if (waiting?.state === "refused") return;
          if (error instanceof NoResponseError) {
            toast.warning(`Could not reach doqtri, so renaming “${note.title}” may not have saved.`, retry);
            return;
          }
          toast.error(error instanceof Error ? error.message : "Could not rename note", retry);
        },
      );
    },
    [creationOf, noteRenamed, run, shownNotes],
  );

  // Blank by default; a template seeds the title and body instead. Into the
  // workspace on screen, named explicitly so a switch in another tab cannot
  // send it elsewhere.
  const createNotes = useCreateNotes({ run, rename: handleRenameNote });
  // On a refusal too, not only on new data: the list may have the note already.
  const creations = noteStore?.creations;
  const notesFound = noteStore?.found;
  useEffect(() => notesFound?.(notes), [creations, notes, notesFound]);
  const handleNewNote = useCallback(
    (template?: NoteTemplate) => {
      if (!canCreate) {
        toast.error(`You're a viewer in ${workspace.name}, so you can't add notes to it.`);
        return;
      }
      setDrawerOpen(false);
      createNotes(planNotes(template, latest.current.shownNotes.map((note) => note.title)), workspace.id);
    },
    [canCreate, createNotes, workspace.id, workspace.name],
  );

  const handleDismissImport = useCallback(
    (id: string) => {
      run(
        { kind: "dismiss", id },
        async () => {
          // RLS allows the owner to delete their own ingest rows; a row it
          // hides is not an error, just nothing deleted, so ask for the ids.
          const { data, error, status } = await createSupabaseBrowserClient()
            .from("ingests")
            .delete()
            .eq("id", id)
            .select("id")
            .abortSignal(AbortSignal.timeout(REQUEST_TIMEOUT_MS));
          // supabase-js reports a lost answer as an error with status 0
          // rather than throwing.
          if (error && isNoAnswer(status)) throw new NoResponseError();
          if (error) throw new Error(error.message);
          if (!data?.length) throw new Error("That import could not be dismissed");
        },
        (error) => {
          if (error instanceof NoResponseError) {
            toast.warning("Could not reach doqtri, so that import may not have been dismissed.");
            return;
          }
          toast.error(error instanceof Error ? error.message : "Could not dismiss that import");
        },
      );
    },
    [run],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const shortcut = vaultShortcut(event);
      if (!shortcut) return;
      event.preventDefault();
      if (shortcut === "switcher") setSwitcherOpen((open) => !open);
      // Held down, the key makes one note.
      else if (!event.repeat) handleNewNote();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNewNote]);

  const handleRibbonAction = useCallback(
    (action: RibbonAction) => {
      switch (action) {
        case "files":
          if (isMobile) {
            setDrawerOpen(true);
            break;
          }
          setExplorerOpen((open) => !open);
          setRibbonActive("files");
          break;
        case "search":
          setSwitcherOpen(true);
          break;
        case "templates":
          navigate("/vault/templates");
          break;
        case "referrals":
          navigate("/vault/referrals");
          break;
        case "graph":
        case "mindmap":
          // Routes rather than panel tabs: the vault-wide views need the whole
          // pane, and the ribbon's active state follows the URL below.
          navigate(`/vault/${action}`);
          break;
        case "settings":
          setSettingsOpen(true);
          break;
      }
    },
    [isMobile, navigate],
  );

  const explorer = (
    <FileExplorer
      notes={shownNotes}
      activeId={activeId}
      header={<WorkspaceSwitcher vaultExport={vaultExport} />}
      canCreate={canCreate}
      onNewNote={() => handleNewNote()}
      onUploadClick={() => {
        setDrawerOpen(false);
        setRetryTarget(null);
        setUploadOpen(true);
      }}
      onSearchClick={() => {
        setDrawerOpen(false);
        setSwitcherOpen(true);
      }}
      onTemplatesClick={() => {
        setDrawerOpen(false);
        navigate("/vault/templates");
      }}
      failedImports={shownImports}
      onDismissImport={handleDismissImport}
      onRetryImport={(target) => {
        setDrawerOpen(false);
        setRetryTarget(target);
        setUploadOpen(true);
      }}
      anchoredIds={anchored ?? undefined}
      isPending={(id) => isNotePending(overlay, id)}
      onDeleteNote={setPendingDelete}
      onRenameNote={(note) => {
        setDrawerOpen(false);
        setPendingRename({ note });
      }}
    />
  );

  return (
    <NoteOverlayProvider value={overlay}>
      <div className="flex h-dvh min-h-0 flex-col overflow-hidden">
        <a
          href="#main"
          onClick={skipToContent}
          className="bg-popover text-popover-foreground sr-only z-50 rounded-lg text-base font-medium shadow-lg focus:not-sr-only focus:fixed focus:px-3 focus:py-2 focus:top-2 focus:left-2 focus-visible:focus-ring"
        >
          Skip to content
        </a>
        <MobileTopBar
          title={mobileTitle}
          // Desktop shows this in the status bar; one live "Saved" is enough.
          saveState={isMobile ? saveState : "idle"}
          canCreate={canCreate}
          onNewNote={() => handleNewNote()}
          accountPage={currentAccountPage}
        />
        <LegalUpdateNotice />

        <div className="flex min-h-0 flex-1">
          <Ribbon
            // On the vault-wide views and the account pages the URL is the
            // truth; elsewhere the last ribbon click is, since those actions
            // only toggle panels.
            active={routeAction ?? (accountPage ? undefined : ribbonActive)}
            onAction={handleRibbonAction}
            isAdmin={isAdmin}
            referralsLive={referralsLive}
            accountPage={currentAccountPage}
          />

          <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
            {/*
              Phones get the explorer in a drawer instead. `max-lg:hidden` covers
              the server render and hydration, before useIsCompactVault can answer;
              the main panel keeps its slot either way, so it never remounts.
            */}
            {explorerOpen && !isMobile && (
              <>
                <ResizablePanel
                  id="explorer"
                  defaultSize={210}
                  minSize={160}
                  maxSize={420}
                  className="min-h-0 max-lg:hidden"
                >
                  {explorer}
                </ResizablePanel>
                <ResizableHandle className="hover:bg-foreground/25 transition-colors max-lg:hidden" />
              </>
            )}

            <ResizablePanel id="main-panel" data-testid="main" className="relative min-h-0">
              <main id="main" tabIndex={-1} className="relative h-full outline-hidden">
                <CreateNoteProvider value={handleNewNote}>
                  <RenameNoteProvider value={handleRenameNote}>
                    {/* A new note opens over any page (DOQ-95), which stays under it until the router moves on. */}
                    <div className={shownNoteId ? "hidden" : "contents"}>
                      <VaultExportContext value={vaultExport}>{children}</VaultExportContext>
                    </div>
                    <NoteHost />
                  </RenameNoteProvider>
                </CreateNoteProvider>
              </main>
              {noteStore?.waiting ? null : <NavigationOverlay />}
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>

        <MobileTabBar
          active={drawerOpen ? "files" : (routeAction ?? (activeId ? "files" : undefined))}
          onAction={handleRibbonAction}
        />

        <StatusBar
          className="max-lg:hidden"
          noteCount={shownNotes.length}
          workspaceName={workspace.name}
          wordCount={wordCount}
          saveState={saveState}
          onRetrySave={retrySave}
        />

        <Sheet open={drawerOpen && isMobile} onOpenChange={setDrawerOpen}>
          <SheetContent
            side="left"
            showCloseButton={false}
            className="w-[85%] max-w-xs gap-0 border-r-border pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
            // Picking a note is the drawer's whole job, so any link closes it.
            onClick={(event) => {
              if ((event.target as HTMLElement).closest("a")) setDrawerOpen(false);
            }}
          >
            <SheetTitle className="sr-only">Notes</SheetTitle>
            <div className="min-h-0 flex-1">{explorer}</div>
          </SheetContent>
        </Sheet>

        <QuickSwitcher
          notes={shownNotes}
          open={switcherOpen}
          onOpenChange={setSwitcherOpen}
        />
        <UploadDialog
          workspaceId={workspace.id}
          open={uploadOpen}
          retry={retryTarget}
          refresh={requestRefresh}
          onOpenChange={(next) => {
            setUploadOpen(next);
            if (!next) setRetryTarget(null);
          }}
        />
        <DeleteNoteDialog
          open={pendingDelete !== null}
          // After a delete the row is gone; land on the explorer's list.
          focusAfterConfirm={() => noteRowLink()}
          title={pendingDelete?.title ?? ""}
          onOpenChange={(next) => {
            if (!next) setPendingDelete(null);
          }}
          onConfirm={() => {
            if (pendingDelete) handleDeleteNote(pendingDelete);
          }}
        />
        <RenameNoteDialog
          key={pendingRename ? `${pendingRename.note.id}:${pendingRename.draft ?? ""}` : "closed"}
          open={pendingRename !== null}
          title={pendingRename?.note.title ?? ""}
          initialValue={pendingRename?.draft}
          // After a rename the trigger is disabled (the rename is in flight),
          // which would drop focus to the page; the row's link is next best.
          focusAfterConfirm={() => noteRowLink(pendingRename?.note.id)}
          onOpenChange={(next) => {
            if (!next) setPendingRename(null);
          }}
          onConfirm={(title) => {
            if (pendingRename) handleRenameNote(pendingRename.note, title);
          }}
        />
        <SettingsDialog
          identity={identity}
          noteCount={shownNotes.length}
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
        />
      </div>
    </NoteOverlayProvider>
  );
}

/** The skip link: into the open note's editor, else the main pane. */
function skipToContent(event: React.MouseEvent) {
  event.preventDefault();
  const editor = document.querySelector<HTMLElement>("#main [data-testid=note-editor] .cm-content");
  editor?.focus();
  if (!editor || document.activeElement !== editor) document.getElementById("main")?.focus();
}

/**
 * A note's link in the explorer (`id`), or its first one, to move focus to
 * when a dialog closes; null when the explorer is not on screen (a phone,
 * with the drawer closed).
 */
function noteRowLink(id?: string): HTMLElement | null {
  const links = [...document.querySelectorAll<HTMLElement>("[data-note-link]")].filter(
    (link) => link.getClientRects().length > 0,
  );
  return (id ? links.find((link) => link.dataset.noteLink === id) : links[0]) ?? null;
}
