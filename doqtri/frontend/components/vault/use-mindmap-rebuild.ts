"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { parseDocMindmap, type DocMindmap } from "@/lib/mindmap-types";
import { useVaultRefresh } from "@/components/vault/note-overlay";

/**
 * Rebuilds a note's concept map through /api/mindmap and shows the map the
 * route answers with at once, rather than waiting for router.refresh() to
 * re-read every note on the page. The refresh still follows, in the
 * background, so the server data catches up. The rebuilt map is shown while
 * `stored` still has the content it had when the route answered: a refresh
 * started earlier can bring that older map back without hiding the new one,
 * and once server data moves on (to this map, or a newer one) it wins.
 * Content, not identity: every refresh hands over a new object.
 *
 * Returns the map to show, whether it is stale, and the rebuild action. A
 * note's workspace calls it once and hands the result to every view of the
 * map it shows (the right panel's Mindmap tab and the live mindmap beside the
 * editor), so a rebuild from either shows in both.
 *
 * `created` is set for a note the server may not have yet (DOQ-95): a
 * rebuild waits for it, and does nothing when the note was refused.
 */
export function useMindmapRebuild({
  docId,
  stored,
  stale,
  created,
}: {
  docId: string;
  stored: DocMindmap | null;
  stale: boolean;
  created?: Promise<unknown>;
}) {
  const refresh = useVaultRefresh();
  const [building, setBuilding] = useState(false);
  const [rebuilt, setRebuilt] = useState<{ base: string; map: DocMindmap } | null>(null);

  const storedKey = useMemo(() => mindmapKey(stored), [stored]);
  // The stored map as of the route's answer, which may be newer than the
  // render that started the rebuild.
  const latestKey = useRef(storedKey);
  useEffect(() => {
    latestKey.current = storedKey;
  }, [storedKey]);

  const current = rebuilt && rebuilt.base === storedKey ? rebuilt : null;

  async function rebuild() {
    setBuilding(true);
    try {
      if (created && !(await created)) return;
      const res = await fetch("/api/mindmap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: docId }),
      });
      const payload: unknown = await res.json().catch(() => null);

      if (!res.ok) {
        const message =
          payload && typeof payload === "object" && "error" in payload
            ? String((payload as { error: unknown }).error)
            : `Could not build the mindmap (${res.status})`;
        throw new Error(message);
      }

      const map =
        payload && typeof payload === "object" && "mindmap" in payload
          ? parseDocMindmap((payload as { mindmap: unknown }).mindmap)
          : null;
      if (map) setRebuilt({ base: latestKey.current, map });

      toast.success("Mindmap rebuilt");
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Mindmap failed");
    } finally {
      setBuilding(false);
    }
  }

  return {
    mindmap: current ? current.map : stored,
    // Just built from the text the server holds, so not stale against it.
    stale: current ? false : stale,
    building,
    rebuild,
  };
}

/** A note's concept map as useMindmapRebuild holds it, with its rebuild action. */
export type MindmapRebuild = ReturnType<typeof useMindmapRebuild>;

/**
 * A stored map's root carries the title the note had when it was built; the
 * views show the note's title now, so a rename (pending or done) reaches it.
 */
export function withRootLabel(mindmap: DocMindmap, title: string): DocMindmap {
  return mindmap.root.label === title ? mindmap : { ...mindmap, root: { ...mindmap.root, label: title } };
}

/** Compares maps by content. */
function mindmapKey(mindmap: DocMindmap | null): string {
  return JSON.stringify(mindmap);
}
