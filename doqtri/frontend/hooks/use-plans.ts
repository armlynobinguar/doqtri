"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useActiveWorkspace } from "@/components/vault/workspace-context";
import { handlesOf } from "@/lib/comments/mentions";
import { loadNotePlans, loadWorkspacePlans, type LoadedPlans, type WorkspacePlan } from "@/lib/plans/client";
import { dayOf, type PlannedNode } from "@/lib/plans/due";
import { ReadSequence } from "@/lib/read-sequence";
import type { WorkspaceRole } from "@/lib/workspace-roles";

const POLL_MS = 60_000;

export type Plans<T extends PlannedNode = PlannedNode> = LoadedPlans<T> & {
  handles: Map<string, string>;
  role: WorkspaceRole;
  /** The reader's day, as of the last read. */
  today: string;
  state: "loading" | "ready" | "failed";
  reload: () => Promise<void>;
};

/**
 * Plans, read again every minute and when the tab comes back to the front,
 * so a node that ships or a day that passes shows. A failed read keeps what
 * was last read.
 */
function usePlans<T extends PlannedNode>(key: string, load: () => Promise<LoadedPlans<T>>): Plans<T> {
  const { active } = useActiveWorkspace();
  const [loaded, setLoaded] = useState<{ key: string; data: LoadedPlans<T>; today: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [reads] = useState(() => new ReadSequence());

  const reload = useCallback(async () => {
    const ticket = reads.start();
    try {
      const data = await load();
      if (!reads.isCurrent(ticket)) return;
      setLoaded({ key, data, today: dayOf(new Date()) });
      setFailed(false);
    } catch {
      if (reads.isCurrent(ticket)) setFailed(true);
    }
  }, [key, load, reads]);

  useEffect(() => {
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
  }, [reload, reads]);

  const current = loaded?.key === key ? loaded : null;
  const people = current?.data.people;
  const handles = useMemo(() => handlesOf(people ?? []), [people]);
  return {
    ...(current?.data ?? { plans: [], people: [], me: null, ledgerRead: true }),
    handles,
    role: active.role,
    today: current?.today ?? "",
    state: current ? "ready" : failed ? "failed" : "loading",
    reload,
  };
}

/** The owners and due dates in one note. */
export function useNotePlans(docId: string): Plans {
  const { active } = useActiveWorkspace();
  return usePlans(docId, useCallback(() => loadNotePlans(docId, active.id), [docId, active.id]));
}

/** Those in every note of the active workspace. */
export function useWorkspacePlans(): Plans<WorkspacePlan> {
  const { active } = useActiveWorkspace();
  return usePlans(active.id, useCallback(() => loadWorkspacePlans(active.id), [active.id]));
}
