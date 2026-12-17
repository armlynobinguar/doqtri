"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useNoteStore } from "@/components/vault/note-store";
import { useActiveWorkspace } from "@/components/vault/workspace-context";
import { loadComments, type LoadedComments } from "@/lib/comments/client";
import { handlesOf } from "@/lib/comments/mentions";
import { ReadSequence } from "@/lib/read-sequence";
import type { WorkspaceRole } from "@/lib/workspace-roles";

/** How often an open note looks for new comments, while its tab is in front. */
const POLL_MS = 30_000;

const NONE: LoadedComments = { threads: [], people: [], me: null, unread: new Set() };

export type NoteComments = LoadedComments & {
  docId: string;
  handles: Map<string, string>;
  /** The user's role in the note's workspace. */
  role: WorkspaceRole;
  state: "loading" | "ready" | "failed";
  reload: () => Promise<void>;
};

/**
 * A note's comments (WP-1.7), read again every half minute and when the tab
 * comes back to the front. A failed read keeps what was last read.
 */
export function useComments(docId: string): NoteComments {
  const { active } = useActiveWorkspace();
  const [loaded, setLoaded] = useState<{ docId: string; data: LoadedComments } | null>(null);
  const [failed, setFailed] = useState(false);
  const [reads] = useState(() => new ReadSequence());
  // The server has nothing to read, or to comment on, until it has the note (DOQ-95).
  const creating = useNoteStore()?.creations.get(docId)?.state === "pending";

  const reload = useCallback(async () => {
    const ticket = reads.start();
    try {
      const data = await loadComments(docId, active.id);
      if (!reads.isCurrent(ticket)) return;
      setLoaded({ docId, data });
      setFailed(false);
    } catch {
      if (reads.isCurrent(ticket)) setFailed(true);
    }
  }, [docId, active.id, reads]);

  useEffect(() => {
    if (creating) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void reload();
    };
    const first = setTimeout(() => void reload(), 0);
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      reads.invalidate();
    };
  }, [creating, reload, reads]);

  const data = loaded?.docId === docId ? loaded.data : null;
  const people = data?.people;
  const handles = useMemo(() => handlesOf(people ?? []), [people]);
  return { ...(data ?? NONE), docId, handles, role: active.role, state: data ? "ready" : failed ? "failed" : "loading", reload };
}
