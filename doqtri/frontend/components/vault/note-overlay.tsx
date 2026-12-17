"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { isServerReachable, NoResponseError } from "@/lib/no-response";
import type { Doc, NoteSummary } from "@/lib/types";

/*
 * Vault actions used to wait for two round trips before the screen changed:
 * the API call, then router.refresh() re-running the layout (the explorer's
 * notes) and the page (every note's text, for the tab, graph and mindmap).
 * The overlay is what the client shows in the meantime: the changes it has
 * asked for and not yet seen in server data, laid over whatever the server
 * last rendered.
 *
 * It is plain state, one entry per pending change, and deliberately not
 * useOptimistic. An optimistic update lasts only while its async transition
 * runs, and while any async transition runs React puts every other
 * transition in its lane: each router push, refresh and back/forward would
 * wait for the rename or delete in flight. Here the request runs outside any
 * transition, so navigation never waits on it.
 *
 * An entry goes away in one of three ways:
 * - the request is refused: that entry alone is dropped, so the old title or
 *   row comes back while other changes stay;
 * - server data shows the change (the layout's notes list the new note, or
 *   have the new title, or
 *   no longer have the note; the failed import is gone), or for an accepted
 *   rename, shows any title but the old one (a teammate renamed it after
 *   us): it is no longer needed, and dropping it on that same render means
 *   no frame shows the old value;
 * - it was confirmed but server data has not shown it for CONFIRMED_TTL_MS:
 *   a fallback, so an entry whose refresh got lost cannot pin a title for
 *   good. Not for a new note, nor its rename: a refresh can be held back for
 *   longer (offline, or another new note open), and the row would go.
 *
 * The refreshes that bring that server data are scheduled with care; see
 * useNoteOverlayState.
 */

/** One pending change. `confirmedAt` is set when the server accepted it. */
type Pending = { token: number; confirmedAt: number | null };

/** A new note, as both the explorer's row and the graph's doc. */
export type AddedNote = Doc & NoteSummary;

/** What the client has asked the server for and not yet seen back. */
export type NoteOverlay = {
  /** New notes (DOQ-95), and the workspace each goes into. */
  created: ReadonlyMap<string, Pending & { note: AddedNote; workspaceId: string }>;
  /** Note id → the title it is being renamed to, and the one it had. */
  titles: ReadonlyMap<string, Pending & { title: string; previousTitle: string }>;
  /** Notes being deleted. */
  deleted: ReadonlyMap<string, Pending>;
  /** Failed imports (ingest ids) being dismissed. */
  dismissed: ReadonlyMap<string, Pending>;
};

export type NoteChange =
  | { kind: "create"; id: string; note: AddedNote; workspaceId: string }
  | { kind: "rename"; id: string; title: string; previousTitle: string }
  | { kind: "delete"; id: string }
  | { kind: "dismiss"; id: string };

export const EMPTY_OVERLAY: NoteOverlay = {
  created: new Map(),
  titles: new Map(),
  deleted: new Map(),
  dismissed: new Map(),
};

/** How long a confirmed change may wait for server data to show it. */
export const CONFIRMED_TTL_MS = 20_000;

const FIELD = { create: "created", rename: "titles", delete: "deleted", dismiss: "dismissed" } as const;

/** The overlay with one more change on it, under `token`. Never mutates `overlay`. */
export function applyChange(overlay: NoteOverlay, change: NoteChange, token: number): NoteOverlay {
  const pending: Pending = { token, confirmedAt: null };
  switch (change.kind) {
    case "create":
      return {
        ...overlay,
        created: new Map(overlay.created).set(change.id, {
          ...pending,
          note: change.note,
          workspaceId: change.workspaceId,
        }),
      };
    case "rename":
      return {
        ...overlay,
        titles: new Map(overlay.titles).set(change.id, {
          ...pending,
          title: change.title,
          previousTitle: change.previousTitle,
        }),
      };
    case "delete":
      return { ...overlay, deleted: new Map(overlay.deleted).set(change.id, pending) };
    case "dismiss":
      return { ...overlay, dismissed: new Map(overlay.dismissed).set(change.id, pending) };
  }
}

/** Without the entry `token` put there; the same overlay if it is gone already. */
export function dropChange(overlay: NoteOverlay, change: NoteChange, token: number): NoteOverlay {
  const field = FIELD[change.kind];
  const map: ReadonlyMap<string, Pending> = overlay[field];
  if (map.get(change.id)?.token !== token) return overlay;
  const next = new Map(map);
  next.delete(change.id);
  return { ...overlay, [field]: next };
}

/**
 * Marks the entry `token` put there as accepted by the server at `now`. A new
 * note takes the `title` the server gave it.
 */
export function confirmChange(
  overlay: NoteOverlay,
  change: NoteChange,
  token: number,
  now: number,
  title?: string,
): NoteOverlay {
  if (change.kind === "create" && title !== undefined) {
    const entry = overlay.created.get(change.id);
    if (entry?.token !== token) return overlay;
    const created = new Map(overlay.created).set(change.id, {
      ...entry,
      note: { ...entry.note, title },
      confirmedAt: now,
    });
    // A rename typed meanwhile starts from that title.
    const rename = overlay.titles.get(change.id);
    const titles = rename ? new Map(overlay.titles).set(change.id, { ...rename, previousTitle: title }) : overlay.titles;
    return { ...overlay, created, titles };
  }
  const field = FIELD[change.kind];
  const map: ReadonlyMap<string, Pending> = overlay[field];
  const entry = map.get(change.id);
  if (entry?.token !== token) return overlay;
  return { ...overlay, [field]: new Map(map).set(change.id, { ...entry, confirmedAt: now }) };
}

function prune<T extends Pending>(
  map: ReadonlyMap<string, T>,
  done: (id: string, entry: T) => boolean,
): ReadonlyMap<string, T> {
  let next: Map<string, T> | null = null;
  for (const [id, entry] of map) {
    if (!done(id, entry)) continue;
    next ??= new Map(map);
    next.delete(id);
  }
  return next ?? map;
}

function rebuilt(overlay: NoteOverlay, parts: NoteOverlay): NoteOverlay {
  return parts.created === overlay.created &&
    parts.titles === overlay.titles &&
    parts.deleted === overlay.deleted &&
    parts.dismissed === overlay.dismissed
    ? overlay
    : parts;
}

/**
 * Without the entries server data already shows: a new note once it is
 * listed (or the vault shows another workspace); a rename once the note has
 * that title (or is gone), or once accepted, any title but the one it had; a
 * delete once the note is gone; a dismissal once the failed import is gone.
 * The same overlay when there are none.
 */
export function settleOverlay(
  overlay: NoteOverlay,
  notes: { id: string; title: string }[],
  failedImports: { id: string }[],
  workspaceId?: string,
): NoteOverlay {
  if (overlay === EMPTY_OVERLAY) return overlay;
  const titles = new Map(notes.map((note) => [note.id, note.title]));
  const imports = new Set(failedImports.map((item) => item.id));
  const created = prune(
    overlay.created,
    (id, entry) => titles.has(id) || (workspaceId !== undefined && entry.workspaceId !== workspaceId),
  );
  return rebuilt(overlay, {
    created,
    titles: prune(overlay.titles, (id, entry) => {
      const title = titles.get(id);
      if (title === undefined && created.has(id)) return false;
      if (title === undefined || title === entry.title) return true;
      // Accepted, and the server has moved on from the old title: to ours,
      // or to a teammate's since, which is the one to show.
      return entry.confirmedAt !== null && title !== entry.previousTitle;
    }),
    deleted: prune(overlay.deleted, (id) => !titles.has(id)),
    dismissed: prune(overlay.dismissed, (id) => !imports.has(id)),
  });
}

/** Without confirmed entries that have waited `ttl` or longer for server data; new notes wait on. */
export function expireOverlay(overlay: NoteOverlay, now: number, ttl = CONFIRMED_TTL_MS): NoteOverlay {
  const expired = (id: string, entry: Pending) =>
    !overlay.created.has(id) && entry.confirmedAt !== null && now - entry.confirmedAt >= ttl;
  return rebuilt(overlay, {
    created: overlay.created,
    titles: prune(overlay.titles, expired),
    deleted: prune(overlay.deleted, expired),
    dismissed: prune(overlay.dismissed, expired),
  });
}

/** When each confirmed entry that can expire was confirmed. */
function expiringTimes(overlay: NoteOverlay): number[] {
  return [...overlay.titles, ...overlay.deleted, ...overlay.dismissed]
    .filter(([id]) => !overlay.created.has(id))
    .map(([, entry]) => entry.confirmedAt)
    .filter((at): at is number => at !== null);
}

function anyConfirmed(overlay: NoteOverlay): boolean {
  return Object.values(overlay).some((map: ReadonlyMap<string, Pending>) =>
    [...map.values()].some((entry) => entry.confirmedAt !== null),
  );
}

/**
 * Notes (or docs) as the overlay says they will be: new notes added where
 * their title sorts, pending renames applied, pending deletes left out, order
 * otherwise unchanged. Hands back `items` itself when the overlay touches
 * none of them, so memoized consumers do not recompute.
 */
export function overlayNotes<T extends { id: string; title: string }>(
  items: T[],
  overlay: NoteOverlay,
): (T | AddedNote)[] {
  if (overlay.created.size === 0 && overlay.titles.size === 0 && overlay.deleted.size === 0) return items;
  const all: (T | AddedNote)[] = [...items];
  for (const [id, { note }] of overlay.created) {
    if (items.some((item) => item.id === id)) continue;
    const at = all.findIndex((item) => item.title.localeCompare(note.title) > 0);
    all.splice(at < 0 ? all.length : at, 0, note);
  }
  const touched = all.some((item) => overlay.titles.has(item.id) || overlay.deleted.has(item.id));
  if (!touched) return all.length === items.length ? items : all;
  return all
    .filter((item) => !overlay.deleted.has(item.id))
    .map((item) => {
      const title = overlay.titles.get(item.id)?.title;
      return title === undefined || title === item.title ? item : { ...item, title };
    });
}

/**
 * Whether this note being new, a rename or a delete of it has not yet shown
 * in server data. Its row offers neither until then, so a second change
 * cannot race the first.
 */
export function isNotePending(overlay: NoteOverlay, id: string): boolean {
  return overlay.created.has(id) || overlay.titles.has(id) || overlay.deleted.has(id);
}

export type RunChange = (
  change: NoteChange,
  /** The request; for a new note, resolves with the title the server gave it. */
  action: () => Promise<string | void>,
  onError: (error: unknown) => void,
) => void;

/** How long a refresh may take before another may start regardless. */
export const REFRESH_WAIT_MS = 10_000;

/**
 * Decides when router.refresh() may run; see useNoteOverlayState. Plain code,
 * not hooks: its state is a few flags that no render reads.
 */
export type RefreshEnv = {
  refresh: (withPush: boolean) => void;
  isNavigating: () => boolean;
  isOffline: () => boolean;
  /** Whether the server answers; asked before refreshing after a lost answer. */
  probe: () => Promise<boolean>;
  /** A refresh went out (true), or is over (false, before any next one); never for one given up on, which may only be slow. */
  onRefresh?: (out: boolean) => void;
};

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function createRefreshScheduler(initial: RefreshEnv) {
  let env = initial;
  let wanted = false;
  let inFlight = false;
  // A request got no answer since server data last arrived: the server may
  // be unreachable even though the browser says it is online.
  let unverified = false;
  let probing = false;
  let giveUp: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    if (!wanted || inFlight || probing || env.isNavigating() || env.isOffline()) return;
    if (unverified) {
      probing = true;
      void env
        .probe()
        .catch(() => false)
        .then((reachable) => {
          probing = false;
          // Unreachable: keep waiting for the next chance, and ask again then.
          if (!reachable) return;
          unverified = false;
          flush();
        });
      return;
    }
    send(false);
  }

  function send(withPush: boolean) {
    wanted = false;
    inFlight = true;
    clearTimeout(giveUp);
    // A refresh that never shows up (lost some way not seen here) must not
    // block every later one.
    giveUp = setTimeout(() => {
      inFlight = false;
      flush();
    }, REFRESH_WAIT_MS);
    env.onRefresh?.(true);
    env.refresh(withPush);
  }

  /** The refresh out, if any, is over: new server data came, or a navigation replaced it. */
  function settled() {
    inFlight = false;
    clearTimeout(giveUp);
    env.onRefresh?.(false);
    flush();
  }

  return {
    /** Swaps in the latest callbacks; the flags stay. */
    setEnv(next: RefreshEnv) {
      env = next;
    },
    /** Asks for a refresh: now if `now` and it is safe, else at the next chance. */
    want(now: boolean) {
      wanted = true;
      if (now) flush();
    },
    /** The vault's refresh, for everything in the shell: see useVaultRefresh. */
    request(options?: { withPush?: boolean }) {
      wanted = true;
      if (options?.withPush) send(true);
      else flush();
    },
    /** A request was answered: the server answers, whatever an earlier one met. */
    answered() {
      unverified = false;
    },
    /**
     * Asks for a refresh after a request got no answer: at the next chance,
     * once the server is seen to answer.
     */
    wantAfterNoAnswer() {
      wanted = true;
      unverified = true;
    },
    settled,
    /** New server data arrived: the server answers, and the refresh out is over. */
    serverData() {
      unverified = false;
      settled();
    },
    /** A chance to run one that was asked for: back online, back in view. */
    flush,
    dispose() {
      clearTimeout(giveUp);
    },
  };
}

/**
 * Owns the overlay; the vault shell calls it once and provides the result.
 *
 * `notes` and `failedImports` are the layout's server data, which entries are
 * settled against. `run` applies `change` at once and calls `action` (the API
 * request) outside any transition. When it resolves, the entry is confirmed
 * and a refresh is asked for, to bring the server data that settles it. When
 * it throws, that entry alone is dropped and `onError` gets the error.
 *
 * Refreshes (`refresh` is router.refresh) are only asked for, here and by the
 * rest of the shell (useVaultRefresh), and run when that is safe:
 * - never while a vault navigation is under way (`navigating`,
 *   `isNavigating`): Next would run the refresh in the same batch as the
 *   push, and the page would not change until it came back. One asked for
 *   meanwhile runs once the navigation commits. The shell also says it is
 *   navigating while the server does not have a new note yet (DOQ-95): a
 *   refresh would find the note's URL missing, and so would one still out
 *   when Back or Forward goes to it;
 * - never while the browser says it is offline: a refresh that cannot reach
 *   the server makes Next reload the whole page, losing unsaved text. It
 *   runs on the `online` event instead;
 * - one at a time: a refresh counts as done when new server data arrives or
 *   a navigation commits (which may have discarded it), and one asked for
 *   meanwhile runs after.
 * Only one that goes with a push to another page (a workspace switch) never
 * waits: it asks for that page, and both are to show at once.
 *
 * A request that got no answer may still have done its work, but asking for
 * a refresh at once would likely fail the same way. It is left until the
 * next navigation commits, the tab comes back into view, or the browser
 * comes back online, and even then runs only once a cheap request shows the
 * server answering. And after each navigation (`location` is the pathname),
 * while accepted changes still wait, the refresh is asked for again, since
 * the navigation may have discarded the earlier one.
 */
export function useNoteOverlayState({
  notes,
  failedImports,
  location,
  navigating,
  isNavigating,
  refresh,
  onRefresh,
  workspaceId,
}: {
  notes: { id: string; title: string }[];
  failedImports: { id: string }[];
  /** The workspace `notes` are from. */
  workspaceId?: string;
  location: string;
  navigating: boolean;
  isNavigating: () => boolean;
  refresh: (withPush: boolean) => void;
  onRefresh?: (out: boolean) => void;
}): { overlay: NoteOverlay; run: RunChange } {
  const [raw, setRaw] = useState(EMPTY_OVERLAY);
  const overlay = useMemo(
    () => settleOverlay(raw, notes, failedImports, workspaceId),
    [raw, notes, failedImports, workspaceId],
  );
  // Settled entries leave the state on this same render, so one cannot
  // linger and later cover a title that changed again on the server.
  if (overlay !== raw) setRaw(overlay);

  const scheduler = useContext(SchedulerContext);
  if (!scheduler) throw new Error("useNoteOverlayState must be used inside VaultRefreshProvider");
  useEffect(() => {
    scheduler.setEnv({ refresh, isNavigating, isOffline, probe: isServerReachable, onRefresh });
  }, [scheduler, refresh, isNavigating, onRefresh]);

  const nextToken = useRef(0);
  const run = useCallback<RunChange>(
    (change, action, onError) => {
      const token = ++nextToken.current;
      setRaw((prev) => applyChange(prev, change, token));
      void (async () => {
        let title: string | void;
        try {
          title = await action();
        } catch (error) {
          setRaw((prev) => dropChange(prev, change, token));
          onError(error);
          // Not now: see above.
          if (error instanceof NoResponseError) scheduler.wantAfterNoAnswer();
          // A refusal is an answer too.
          else scheduler.answered();
          // Some of a template's notes may have been made before one was refused.
          if (change.kind === "create") scheduler.want(true);
          return;
        }
        setRaw((prev) => confirmChange(prev, change, token, Date.now(), title ?? undefined));
        scheduler.answered();
        scheduler.want(true);
      })();
    },
    [scheduler],
  );

  // New server data: the refresh out, if any, is done.
  useEffect(() => {
    scheduler.serverData();
  }, [notes, failedImports, scheduler]);

  const latest = useRef(overlay);
  useEffect(() => {
    latest.current = overlay;
  }, [overlay]);

  // A navigation committed: it may have discarded the refresh out, so ask
  // again while accepted changes wait, and run whatever waited for it.
  const lastLocation = useRef(location);
  useEffect(() => {
    if (navigating) return;
    if (lastLocation.current !== location && anyConfirmed(latest.current)) scheduler.want(false);
    lastLocation.current = location;
    scheduler.settled();
  }, [location, navigating, scheduler]);

  // Back online, or back in view: run a refresh that waited for it.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") scheduler.flush();
    };
    window.addEventListener("online", scheduler.flush);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", scheduler.flush);
      document.removeEventListener("visibilitychange", onVisible);
      scheduler.dispose();
    };
  }, [scheduler]);

  // The fallback for a confirmed entry that server data never shows.
  useEffect(() => {
    const times = expiringTimes(overlay);
    if (times.length === 0) return;
    const expire = () => {
      // Not lost, only held back: it will show.
      if (isNavigating()) timer = setTimeout(expire, REFRESH_WAIT_MS);
      else setRaw((prev) => expireOverlay(prev, Date.now()));
    };
    let timer = setTimeout(expire, Math.max(0, Math.min(...times) + CONFIRMED_TTL_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [overlay, isNavigating]);

  return { overlay, run };
}

const SchedulerContext = createContext<ReturnType<typeof createRefreshScheduler> | null>(null);

/** Around the whole vault shell, so that all of it refreshes through the one scheduler. */
export function VaultRefreshProvider({ children }: { children: React.ReactNode }) {
  // Made once; useNoteOverlayState swaps its callbacks in. Until then a
  // refresh asked for waits.
  const [scheduler] = useState(() =>
    createRefreshScheduler({ refresh: () => {}, isNavigating: () => true, isOffline, probe: isServerReachable }),
  );
  return <SchedulerContext.Provider value={scheduler}>{children}</SchedulerContext.Provider>;
}

/**
 * router.refresh() at the next moment it is safe (useNoteOverlayState); at
 * once outside the vault shell. Never call router.refresh() itself in the
 * shell. `withPush`: right after a push to another page, to go with it.
 */
export function useVaultRefresh(): (options?: { withPush?: boolean }) => void {
  const router = useRouter();
  return useContext(SchedulerContext)?.request ?? router.refresh;
}

const NoteOverlayContext = createContext<NoteOverlay>(EMPTY_OVERLAY);

export const NoteOverlayProvider = NoteOverlayContext.Provider;

/** The vault's pending changes; empty outside the vault shell. */
export function useNoteOverlay(): NoteOverlay {
  return useContext(NoteOverlayContext);
}

/** Notes or docs from server data, with the vault's new notes and its pending renames and deletes applied. */
export function useOverlaidNotes<T extends { id: string; title: string }>(items: T[]): (T | AddedNote)[] {
  const overlay = useNoteOverlay();
  return useMemo(() => overlayNotes(items, overlay), [items, overlay]);
}

/** A note's title, or the one it is being renamed to. */
export function useNoteTitle(id: string, title: string): string {
  return useNoteOverlay().titles.get(id)?.title ?? title;
}

/**
 * Renames a note the way the explorer's rename dialog does (DOQ-32): the new
 * title shows at once everywhere, and comes back if the server refuses it,
 * with the reason in a toast. Throws, renaming nothing, when another note
 * already has the title, or with NoteChangePendingError while a rename or
 * delete of the note is still on its way: one change per note at a time, as
 * the explorer's row allows, so two renames never race. The vault shell
 * provides it; the note's title bar (D-121) renames through it.
 */
export type RenameNote = (note: { id: string; title: string }, title: string) => void;

/** A rename refused because another change to the note has not shown in server data yet. */
export class NoteChangePendingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoteChangePendingError";
  }
}

const RenameNoteContext = createContext<RenameNote | null>(null);

export const RenameNoteProvider = RenameNoteContext.Provider;

/** The vault's rename; null outside the vault shell. */
export function useRenameNote(): RenameNote | null {
  return useContext(RenameNoteContext);
}
