"use client";

import { useMemo } from "react";
import { MindmapStudio } from "@/components/vault/mindmap-studio";
import { buildGlobalMindmap } from "@/lib/global-mindmap";
import type { Doc } from "@/lib/types";
import type { SavedStyle } from "@/lib/mindmap-style-sync";
import { useNavigate } from "@/components/vault/navigation";
import { useNoteStore } from "@/components/vault/note-store";
import { MindmapPromoBanner } from "@/components/promo/mindmap-promo-banner";
import { useOverlaidNotes } from "@/components/vault/note-overlay";
import { SendToHackathonButton, type HackathonSendSetup } from "@/components/vault/send-to-hackathon-dialog";

/**
 * The vault-wide mindmap. Concepts from every document in one map, with the
 * ones several documents reach drawn as hubs. Pending renames and deletes
 * from the explorer show here at once.
 *
 * `hackathon` is what "Send to qdit hackathon" needs (WP-4.7), or null to hide
 * it: the page passes it only to a workspace admin or owner with qdit
 * connected, and the button stays hidden unless NEXT_PUBLIC_QDIT_HACKATHON=1.
 */
export function GlobalMindmap({
  docs: serverDocs,
  savedStyle,
  hackathon = null,
}: {
  docs: Doc[];
  savedStyle: SavedStyle;
  hackathon?: HackathonSendSetup | null;
}) {
  const navigate = useNavigate();
  const store = useNoteStore();
  const docs = useOverlaidNotes(serverDocs);
  const graph = useMemo(() => buildGlobalMindmap(docs), [docs]);

  const documentCount = docs.length;
  const hubCount = graph.nodes.filter((node) => node.kind === "hub").length;
  const conceptCount = graph.nodes.filter(
    (node) => node.kind === "concept" || node.kind === "hub",
  ).length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-border bg-background flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3 max-lg:justify-center">
        {/* The mobile top bar already names the view. */}
        <h1 className="text-foreground truncate text-md font-semibold tracking-tight max-lg:sr-only">
          Global mindmap
        </h1>

        <div className="text-label flex shrink-0 items-center gap-3 text-xs">
          <span className="max-lg:hidden">Drag to arrange · right-click to release</span>
          <span className="max-[380px]:hidden">
            {documentCount} {documentCount === 1 ? "note" : "notes"}
          </span>
          <span>
            {conceptCount} {conceptCount === 1 ? "concept" : "concepts"}
          </span>
          <Legend color="var(--mindmap-document-stroke)" label="Note" />
          <Legend
            color="var(--mindmap-hub-stroke)"
            label={`Shared (${hubCount})`}
          />
          <SendToHackathonButton setup={hackathon} noteCount={documentCount} />
        </div>
      </header>

      <MindmapPromoBanner />

      <MindmapStudio
        scope="global"
        savedStyle={savedStyle}
        title="Global mindmap"
        graph={graph}
        // A forest, not one tree: several notes are roots, so rings would stack
        // them on top of each other instead of spreading them out.
        defaultLayout="free"
        onNodeClick={(node) => {
          if (!node.href) return;
          const id = node.href.split("/")[2];
          // Its mindmap is a page of the server's, which does not have a new note yet (DOQ-95).
          if (store?.creation(id)?.state === "pending") store.open(id);
          else navigate(node.href);
        }}
        // Only notes open anything; concepts and hubs are labels.
        isClickable={(node) => Boolean(node.href)}
        emptyMessage="Upload a document to start the global mindmap."
      />
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span
        aria-hidden
        className="size-2 rounded-full"
        style={{ backgroundColor: color }}
      />
      {label}
    </span>
  );
}
