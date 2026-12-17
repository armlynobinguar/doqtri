"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { DoqtriLoader } from "@/components/brand/doqtri-loader";
import { useNavigate, useNavigationStatus } from "@/components/vault/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isMindmapStaleWeb } from "@/lib/mindmap-hash-web";
import { guardUnload } from "@/lib/save-retry";
import { parseDocMindmap } from "@/lib/mindmap-types";
import { saveKeptText } from "@/lib/note-saver";
import { relink, type CreatedNote, type NewNote, type NoteCreation } from "@/lib/template-notes";
import { useNoteOverlay } from "@/components/vault/note-overlay";
import {
  addNotes,
  dropNote,
  EMPTY_HOST,
  EMPTY_NOTE_STORE,
  hostShows,
  hostStep,
  keepEditorCopy,
  losesTextOnUnload,
  notePathId,
  refreshVerdict,
  seedNotes,
  takeRename,
  takeRow,
  type EditorCopy,
  type HostEvent,
  type HostState,
  type NoteRow,
  type NoteSnapshot,
  type NoteStore,
  type UnsavedText,
} from "@/lib/note-store";
import type { Doc } from "@/lib/types";

/*
 * Opening another note of the workspace on the client (DOQ-43, WP-1.7).
 *
 * The note page used to be the editor's home, so every note switch was a
 * server render that read every note of the workspace again. Now the page
 * only sends that snapshot (NoteSnapshotSeed), and the editor lives in the
 * vault shell (NoteHost), fed from the client's copy of the notes. A switch
 * within the workspace pushes /vault/<id> onto the history itself, with no
 * request for the route, and the note shows from the copy at once. The
 * editor then reads its row again and stays read-only until it answers
 * (useCheckedCopy). Leaving a note saves what is typed before its lock goes
 * (hooks/use-doc-lock.ts), and the copy takes the saved text.
 *
 * The editor is hosted in the shell rather than the page because a pushed
 * URL leaves Next's route tree on the note the page was rendered for. The
 * next router.refresh() (a rename, a rebuilt map, a heading rename) renders
 * the page for the URL's note, and Next remounts the page under a new
 * [docId]: an editor in the page would lose its caret, unsaved text and lock
 * mid-edit. The shell is not remounted.
 *
 * Which note the host shows is decided by hostStep() in lib/note-store.ts.
 * Everything else (another workspace's note, an unknown id, every other
 * vault route) still goes through the server with the navigation loader.
 *
 * A new note (DOQ-95) is added to the copy and opened before the server has
 * it, from any vault page: the shell hides the page it was opened over. Until
 * the create is answered nothing asks the server for the note or its route.
 * Its editor waits to lock, save and rename (NoteCreation); text left behind
 * by an editor that closed meanwhile is kept with the creation, and saved
 * once the note exists. Opened while a refresh is out, its URL waits for that
 * one (HostState.waiting).
 *
 * Known and accepted:
 * - A direct load or reload shows the loader in the main pane until the page
 *   hydrates: the editor is no longer in the server's HTML (it rendered on
 *   the client only before, too).
 * - Only the opened note is read again. The other notes' copies (titles and
 *   text for the graph, backlinks and [[wikilinks]]) stay as the last server
 *   render sent them, plus this client's own saves, renames and deletes,
 *   until the next one. A workspace switch made in another tab is not seen
 *   by switches here; the next server render's WorkspaceGuard catches it.
 */

/** A note's row read again: null when it is gone, undefined when the read failed. */
type Reread = (id: string) => Promise<NoteRow | null | undefined>;

type NoteStoreValue = {
  /** The note the host shows, from the copy. */
  shown: Doc | null;
  /** Whether the shown note was opened from the copy, so its row must be read again. */
  recheck: boolean;
  /** The copy's notes, for the graph, backlinks and [[wikilinks]]. */
  docs: Doc[];
  unsaved: ReadonlyMap<string, UnsavedText>;
  /** New notes the server has not listed yet (DOQ-95). */
  creations: ReadonlyMap<string, NoteCreation>;
  /** The same as of now, for handlers. */
  creation: (id: string) => NoteCreation | undefined;
  /** Whether the server has yet to answer for a new note, as of now. */
  creating: () => boolean;
  /** Told when the vault's router.refresh() goes out and when it is over; see open(). */
  onRefresh: (out: boolean) => void;
  /** Whether the shown note's URL waits for a refresh: a navigation under way then goes on under the note. */
  waiting: boolean;
  /**
   * Shows new notes of `workspaceId` and opens the last, while `sent` creates
   * them. Settles as `sent` does, once the copy has what the server answered
   * or, refused, no longer has the notes. `rename` is for found().
   */
  create: (
    notes: NewNote[],
    workspaceId: string,
    sent: Promise<Map<string, CreatedNote>>,
    rename: NoteCreation["rename"],
  ) => Promise<Map<string, CreatedNote>>;
  /**
   * The server lists these notes. A refused one among them exists after all
   * (made before another of its template was refused, or by a request whose
   * answer was lost): it is a note like any other from here, and what was
   * typed in it is saved.
   */
  found: (listed: { id: string; title: string }[]) => void;
  /** Lets go of what was typed in refused notes. */
  forget: (ids: string[]) => void;
  open: (id: string) => void;
  seed: (snapshot: NoteSnapshot, docId: string) => void;
  reread: Reread;
  /**
   * An editor closed. A promise is a last save still out: the note stays
   * hidden until it settles, so it reopens on the text that save stored.
   */
  leave: (id: string, copy: EditorCopy | Promise<EditorCopy>, outlivesPage?: () => boolean) => void;
  renamed: (id: string, renamed: { title: string; markdown?: string; version?: number }) => void;
  deleted: (id: string) => void;
};

const NoteStoreContext = createContext<NoteStoreValue | null>(null);

/** A new note's row as the server makes it, text aside. */
const NEW_ROW = { version: 1, mindmap: null, mindmapStale: false };

/** Reads one note of the workspace through RLS, with its map's staleness decided here. */
async function readRow(id: string, workspaceId: string): Promise<NoteRow | null | undefined> {
  try {
    const { data, error } = await createSupabaseBrowserClient()
      .from("documents")
      .select("markdown, version, mindmap, mindmap_hash")
      .eq("id", id)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (error) return undefined;
    if (!data) return null;
    const mindmap = parseDocMindmap(data.mindmap);
    return {
      markdown: data.markdown as string,
      version: Number(data.version),
      mindmap,
      // A note with no map is not "stale", as in lib/load-docs.ts.
      mindmapStale: mindmap !== null && (await isMindmapStaleWeb(data.markdown, data.mindmap_hash)),
    };
  } catch {
    return undefined;
  }
}

/** The vault's copy of the active workspace's notes; the vault shell provides it. */
export function NoteStoreProvider({ workspaceId, children }: { workspaceId: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const navigate = useNavigate();
  const { isNavigating, started, startedNow } = useNavigationStatus();

  // The refs are the truth, written only from handlers and effects; the
  // state mirrors them so the vault renders what they hold.
  const storeRef = useRef<NoteStore>(EMPTY_NOTE_STORE);
  const [store, setStore] = useState<NoteStore>(EMPTY_NOTE_STORE);
  const update = useCallback((change: (store: NoteStore) => NoteStore) => {
    const next = change(storeRef.current);
    if (next === storeRef.current) return;
    storeRef.current = next;
    setStore(next);
  }, []);

  const hostRef = useRef<HostState>(EMPTY_HOST);
  const [host, setHost] = useState<HostState>(EMPTY_HOST);
  const step = useCallback(
    (event: HostEvent) => {
      const next = hostStep(hostRef.current, event, startedNow());
      if (next === hostRef.current) return;
      hostRef.current = next;
      setHost(next);
    },
    [startedNow],
  );

  const creationsRef = useRef<ReadonlyMap<string, NoteCreation>>(new Map());
  const [creations, setCreations] = useState<ReadonlyMap<string, NoteCreation>>(new Map());
  const updateCreations = useCallback((change: (creations: Map<string, NoteCreation>) => void) => {
    const next = new Map(creationsRef.current);
    change(next);
    creationsRef.current = next;
    setCreations(next);
  }, []);
  const creation = useCallback((id: string) => creationsRef.current.get(id), []);
  const creating = useCallback(() => [...creationsRef.current.values()].some(({ state }) => state === "pending"), []);
  const isCreating = useCallback((id: string) => creationsRef.current.get(id)?.state === "pending", []);

  // Notes whose editor closed and whose last save is still out: shown again
  // once it settles, from the text it stored.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());

  const shownId = hostShows(host, pathname);
  const shown = useMemo(
    () =>
      shownId && !leaving.has(shownId) && store.workspaceId === workspaceId
        ? (store.docs.find((doc) => doc.id === shownId) ?? null)
        : null,
    [store, shownId, leaving, workspaceId],
  );

  // For handlers: the path as last rendered, the note shown then, and the one
  // whose editor is open.
  const editingId = shown?.id ?? null;
  const rendered = useRef({ pathname, shownId, editingId });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    rendered.current = { pathname, shownId, editingId };
    // Its editor holds the text now, and hands it back as it closes.
    const opened = editingId ? creationsRef.current.get(editingId) : undefined;
    if (opened) opened.kept = undefined;
    // For a vault that is left: nothing is open in it any more.
    return () => {
      rendered.current = { pathname, shownId: null, editingId: null };
    };
  }, [pathname, shownId, editingId]);

  // The router caught up with a pushed URL, or went elsewhere.
  useLayoutEffect(() => {
    step({ type: "router", pathname, location: window.location.pathname });
  }, [pathname, step]);

  const has = useCallback(
    (id: string) => storeRef.current.workspaceId === workspaceId && storeRef.current.docs.some((doc) => doc.id === id),
    [workspaceId],
  );

  // A new note's URL pushed while a refresh is out makes Next ask the server
  // for that URL, find nothing and load the page again, losing the note. So
  // the note shows at once, and its URL waits for the refresh.
  const refreshOut = useRef(false);
  /** The id of the note whose URL waits, unless the user has gone elsewhere since. */
  const waitingId = useCallback(() => {
    const { waiting, trusted } = hostRef.current;
    return waiting?.navigations === startedNow() ? (trusted?.id ?? null) : null;
  }, [startedNow]);
  const onRefresh = useCallback(
    (out: boolean) => {
      refreshOut.current = out;
      if (out || !hostRef.current.waiting || isNavigating()) return;
      const id = waitingId();
      // The vault may show another workspace by now.
      const pushed = id !== null && has(id);
      step({ type: "waited", pushed });
      if (pushed) window.history.pushState(null, "", `/vault/${id}`);
    },
    [has, isNavigating, step, waitingId],
  );

  const open = useCallback(
    (id: string) => {
      const href = `/vault/${id}`;
      const here = rendered.current;
      if (here.shownId === id) return;
      // Only from a note shown here, to a note of the same workspace in the
      // copy, and never over a server navigation still under way. A note the
      // server does not have yet can only be opened here.
      const creating = isCreating(id);
      if (!creating && (!here.shownId || isNavigating() || !has(id))) {
        navigate(href);
        return;
      }
      const waits = creating && refreshOut.current;
      step({ type: "open", id, creating, waiting: waits ? { navigating: isNavigating() } : undefined });
      if (!waits) window.history.pushState(null, "", href);
    },
    [has, isCreating, isNavigating, navigate, step],
  );

  // Back and forward to a note stay on the client. Next restores the history
  // entry's route tree; the host follows the URL. To any other route the
  // router leads, and the host lets go when it gets there.
  useEffect(() => {
    const onPopState = () => {
      step({ type: "waited", pushed: false });
      const path = window.location.pathname;
      const id = notePathId(path);
      const here = rendered.current;
      if (!id || id === here.shownId) return;
      if (!has(id)) {
        // Deleted since, or another workspace's: the server decides, unless it
        // never had the note. (Next's own listener may ask it all the same;
        // this navigation takes the place of that one.)
        const state = creationsRef.current.get(id)?.state;
        if (state === "pending" || state === "refused") navigate("/vault", { replace: true });
        else navigate(path);
        return;
      }
      step({ type: "popstate", id, fromNote: here.shownId !== null, creating: isCreating(id) });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [has, isCreating, navigate, step]);

  // The same notes for the unload guard, each with whether its request
  // would survive the page unloading.
  const pendingLeaves = useRef(new Map<string, () => boolean>());

  const leave = useCallback(
    (id: string, copy: EditorCopy | Promise<EditorCopy>, outlivesPage: () => boolean = () => false) => {
      // Not saved yet, since there was no note to save to: see create().
      const creating = creationsRef.current.get(id);
      if (creating && creating.state !== "created" && !(copy instanceof Promise)) creating.kept = copy.unsaved;
      // Nothing was left to save (also React's development double mount):
      // the copy is current at once, and the note never hides.
      if (!(copy instanceof Promise)) {
        update((store) => keepEditorCopy(store, id, copy));
        return;
      }
      // Hidden until the save settles, which it does within the saver's
      // LEAVE_TIMEOUT_MS: a save that times out counts as failed, and its
      // text comes back as unsaved.
      setLeaving((ids) => new Set(ids).add(id));
      pendingLeaves.current.set(id, outlivesPage);
      void copy
        .then((settled) => {
          update((store) => keepEditorCopy(store, id, settled));
          if (!settled.unsaved) return;
          const title = storeRef.current.docs.find((doc) => doc.id === id)?.title ?? "a note";
          toast.error(`Could not save “${title}”. Its text is kept in this tab and comes back when you reopen it.`);
        })
        .finally(() => {
          if (pendingLeaves.current.get(id) === outlivesPage) pendingLeaves.current.delete(id);
        })
        .finally(() =>
          setLeaving((ids) => {
            const next = new Set(ids);
            next.delete(id);
            return next;
          }),
        );
    },
    [update],
  );

  /** Saves text kept from a new note's editor that closed before the note existed. */
  const saveKept = useCallback(
    (id: string, markdown: string, kept: UnsavedText, text = kept.text) =>
      leave(id, saveKeptText(id, markdown, { ...kept, text }).then((copy) => ({ ...copy, restored: kept }))),
    [leave],
  );

  const found = useCallback(
    (listed: { id: string; title: string }[]) => {
      const refused = listed.flatMap(({ id, title }) => {
        const creation = creationsRef.current.get(id);
        return creation?.state === "refused" ? [{ id, title, creation }] : [];
      });
      if (refused.length === 0) return;
      updateCreations((creations) => refused.forEach(({ id }) => creations.delete(id)));
      // Saved now, not when it is reopened: `unsaved` goes with the workspace
      // shown. In the copy, so a save that fails has where to leave the text.
      for (const { id, title, creation } of refused) {
        const { kept, markdown } = creation;
        if (!kept) continue;
        update((store) => addNotes(store, workspaceId, [{ ...NEW_ROW, id, title, markdown }], [[id, kept]]));
        saveKept(id, markdown, kept);
      }
      for (const { id, title, creation } of refused) if (creation.title) creation.rename({ id, title }, creation.title);
    },
    [saveKept, update, updateCreations, workspaceId],
  );

  const seed = useCallback(
    (snapshot: NoteSnapshot, docId: string) => {
      const before = storeRef.current;
      const fresh = before.workspaceId !== snapshot.workspaceId || snapshot.loadedAt >= before.loadedAt;
      update((store) => seedNotes(store, snapshot, creationsRef.current));
      const listed = snapshot.docs.filter((doc) => creationsRef.current.get(doc.id)?.state === "created");
      if (listed.length > 0) updateCreations((creations) => listed.forEach((doc) => creations.delete(doc.id)));
      // The shell still shows another workspace: WorkspaceGuard refreshes it,
      // and this runs again once it has.
      if (snapshot.workspaceId !== workspaceId) return;
      // Before the host shows one: its editor must not wait for its create.
      found(snapshot.docs);
      const location = window.location.pathname;
      if (location === `/vault/${docId}` && !has(docId)) {
        // A page brought back from the router's cache, for a note this copy
        // no longer has: ask the server again.
        if (!isNavigating()) navigate(location);
        return;
      }
      step({ type: "seed", id: docId, location, fresh });
    },
    [found, has, isNavigating, navigate, step, update, updateCreations, workspaceId],
  );

  const reread = useCallback<Reread>(
    async (id) => {
      const row = await readRow(id, workspaceId);
      if (row) update((store) => takeRow(store, id, row));
      if (row === null) {
        // Deleted, or no longer this workspace's: the server says which (a
        // 404, or the workspace it is in now).
        update((store) => dropNote(store, id));
        if (hostRef.current.trusted?.id === id) navigate(`/vault/${id}`);
      }
      return row;
    },
    [navigate, update, workspaceId],
  );

  const create = useCallback(
    (
      notes: NewNote[],
      into: string,
      sent: Promise<Map<string, CreatedNote>>,
      rename: NoteCreation["rename"],
    ) => {
      // Tried again, some may be in the copy already: see found().
      const made = notes.filter((note) => !has(note.id));
      const ids = made.map((note) => note.id);
      const settled = sent.then(
        (created) => {
          updateCreations((creations) => {
            for (const id of ids) creations.get(id)!.state = "created";
          });
          for (const id of ids) {
            const { title, markdown, retitled } = created.get(id)!;
            update((store) => takeRename(takeRow(store, id, { ...NEW_ROW, markdown }), id, { title }));
            const { kept } = creationsRef.current.get(id)!;
            // Open again, its editor has the text and saves it itself.
            if (!kept || rendered.current.editingId === id) continue;
            saveKept(id, markdown, kept, relink(kept.text, retitled));
          }
          return created;
        },
        (error: unknown) => {
          updateCreations((creations) => {
            for (const id of ids) creations.get(id)!.state = "refused";
          });
          update((store) => ids.reduce(dropNote, store));
          // Before anyone hears of it, so no refresh asks for the dead URL.
          const waiting = waitingId();
          if (mounted.current && ids.includes(waiting ?? notePathId(window.location.pathname) ?? "")) {
            step({ type: "waited", pushed: false });
            navigate("/vault", { replace: waiting === null });
          }
          throw error;
        },
      );
      const now = new Date().toISOString();
      updateCreations((creations) => {
        for (const { id, markdown } of made) {
          // Tried again: with what was typed the last time.
          const { kept, title } = creations.get(id) ?? {};
          const done = settled.then(
            (created) => created.get(id) ?? null,
            () => null,
          );
          creations.set(id, { state: "pending", done, markdown, kept, title, rename });
        }
      });
      // Tried again from another workspace, or from outside the vault: made there, unseen.
      if (into === workspaceId && mounted.current) {
        update((store) => {
          const docs = notes.map(({ id, title, markdown }) => ({ ...NEW_ROW, id, title, markdown, created_at: now }));
          const typed = ids.flatMap((id): [string, UnsavedText][] => {
            const kept = creationsRef.current.get(id)?.kept;
            return kept ? [[id, kept]] : [];
          });
          return addNotes(store, into, docs, typed);
        });
        open(notes[notes.length - 1].id);
      }
      return settled;
    },
    [has, navigate, open, saveKept, step, update, updateCreations, waitingId, workspaceId],
  );

  // The creations stay, so Back knows their URLs are dead.
  const forget = useCallback((ids: string[]) => {
    for (const id of ids) {
      const creation = creationsRef.current.get(id);
      if (creation?.state === "refused") creation.kept = creation.title = undefined;
    }
  }, []);

  // The editor's own guard goes with it: text only the copy holds now, or a
  // last save still out, asks before the tab closes.
  const shownRef = useRef<string | null>(null);
  useEffect(() => {
    shownRef.current = shown?.id ?? null;
  }, [shown]);
  useEffect(
    () => guardUnload(() =>
        losesTextOnUnload(
          storeRef.current,
          shownRef.current,
          pendingLeaves.current.values(),
          creationsRef.current.values(),
        ),
      ),
    [],
  );

  const renamed = useCallback(
    (id: string, next: { title: string; markdown?: string; version?: number }) =>
      update((store) => takeRename(store, id, next)),
    [update],
  );
  const deleted = useCallback(
    (id: string) => {
      update((store) => dropNote(store, id));
      updateCreations((creations) => creations.delete(id));
    },
    [update, updateCreations],
  );

  const value = useMemo<NoteStoreValue>(
    () => ({
      shown,
      recheck: shown !== null && host.trusted?.recheck === true,
      docs: store.docs,
      unsaved: store.unsaved,
      creations,
      creation,
      creating,
      onRefresh,
      waiting: host.waiting?.navigations === started,
      create,
      found,
      forget,
      open,
      seed,
      reread,
      leave,
      renamed,
      deleted,
    }),
    [shown, host, started, store, creations, creation, creating, onRefresh, create, found, forget, open, seed, reread, leave, renamed, deleted],
  );

  return <NoteStoreContext.Provider value={value}>{children}</NoteStoreContext.Provider>;
}

/** The vault's note copy and host state; null outside the vault shell. */
export function useNoteStore(): NoteStoreValue | null {
  return useContext(NoteStoreContext);
}

/** The id of the note the vault shows, when it shows one. */
export function useShownNoteId(): string | undefined {
  return useContext(NoteStoreContext)?.shown?.id;
}

/**
 * Opens a note: on the client when it can (see NoteStoreProvider), else
 * through the server with the navigation loader.
 */
export function useOpenNote(): (id: string) => void {
  const store = useContext(NoteStoreContext);
  const navigate = useNavigate();
  return store?.open ?? ((id) => navigate(`/vault/${id}`));
}

/**
 * A link to a note that opens it through useOpenNote. The real `href` stays,
 * so modifier-clicks, middle-clicks and "open in new tab" load the note
 * page as before. While a note is shown a click never uses a prefetch, so
 * none is made; nor for a new note the server may not have yet (DOQ-95).
 */
export function NoteLink({
  noteId,
  onNavigate,
  ...props
}: Omit<React.ComponentProps<typeof Link>, "href"> & { noteId: string }) {
  const store = useContext(NoteStoreContext);
  const open = useOpenNote();
  const added = useNoteOverlay().created.has(noteId);
  return (
    <Link
      prefetch={store?.shown || added ? false : undefined}
      {...props}
      href={`/vault/${noteId}`}
      onNavigate={(event) => {
        onNavigate?.(event);
        event.preventDefault();
        open(noteId);
      }}
    />
  );
}

/**
 * What the note page renders: it hands the snapshot it loaded to the vault's
 * copy, in a layout effect so the host shows the note before the browser
 * paints. Until the host shows it (the server's HTML, before hydration) it
 * stands in with the loader.
 */
export function NoteSnapshotSeed({ docId, ...snapshot }: NoteSnapshot & { docId: string }) {
  const store = useContext(NoteStoreContext);
  const seed = store?.seed;
  const { workspaceId, loadedAt, docs } = snapshot;
  useLayoutEffect(() => {
    seed?.({ workspaceId, loadedAt, docs }, docId);
  }, [seed, workspaceId, loadedAt, docs, docId]);
  if (store?.shown) return null;
  return (
    <div data-testid="note-loading" className="flex h-full w-full items-center justify-center">
      <DoqtriLoader className="w-20" />
    </div>
  );
}

/** How long before a failed re-read is tried again. */
const REREAD_RETRY_MS = 500;

/**
 * For an editor opened from the copy (`docId`; null otherwise): whether its
 * row is still being read again. The editor stays read-only meanwhile, so no
 * save goes out on the copy's version before it is checked. A newer row
 * replaces the copy's text (`adopt`); a newer row under text a failed save
 * left gets the conflict banner (`conflict`). A failed read is tried once
 * more, then the row is loaded as Reload does; if that fails too, or would
 * replace unsaved text, the editor stays read-only.
 */
export function useCheckedCopy(
  docId: string | null,
  editor: {
    version: () => number;
    text: () => string;
    unsaved: () => boolean;
    adopt: (row: NoteRow) => void;
    conflict: () => void;
    reload: () => Promise<boolean>;
  },
): boolean {
  const reread = useContext(NoteStoreContext)?.reread;
  const [checking, setChecking] = useState(docId !== null && reread !== undefined);
  const latest = useRef(editor);
  useEffect(() => {
    latest.current = editor;
  });
  useEffect(() => {
    if (!docId || !reread) return;
    let live = true;
    void (async () => {
      let row = await reread(docId);
      if (row === undefined && live) {
        await new Promise((resolve) => setTimeout(resolve, REREAD_RETRY_MS));
        if (live) row = await reread(docId);
      }
      if (!live) return;
      const { version, text, unsaved, adopt, conflict, reload } = latest.current;
      if (row) {
        const verdict = refreshVerdict({ version: version(), text: text(), unsaved: unsaved() }, row);
        if (verdict === "adopt") adopt(row);
        else if (verdict === "conflict") conflict();
        setChecking(false);
        return;
      }
      // Gone: the server navigation the copy started takes over.
      if (row === null || unsaved()) return;
      if ((await reload()) && live) setChecking(false);
    })();
    return () => {
      live = false;
    };
  }, [docId, reread]);
  return checking;
}
