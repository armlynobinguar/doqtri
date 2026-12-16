"use client";

import { NoteLink } from "@/components/vault/note-store";
import { useMemo } from "react";
import { CornerDownLeftIcon } from "lucide-react";
import { PanelSectionHeader } from "@/components/vault/panel-section";
import { ScrollArea } from "@/components/ui/scroll-area";
import { buildBacklinks } from "@/lib/wikilinks";
import type { Doc } from "@/lib/types";

/** Notes that link to the active note, derived from their markdown. */
export function BacklinksList({
  docs,
  activeId,
}: {
  docs: Doc[];
  activeId: string;
}) {
  const backlinks = useMemo(
    () => buildBacklinks(docs, activeId),
    [docs, activeId],
  );

  return (
    <div
      data-testid="backlinks"
      className="flex h-[136px] shrink-0 flex-col"
    >
      <PanelSectionHeader
        icon={<CornerDownLeftIcon />}
        title="Backlinks"
        action={<span className="text-label text-xs tabular-nums">{backlinks.length}</span>}
      />

      <ScrollArea className="min-h-0 flex-1">
        {backlinks.length === 0 ? (
          <p className="text-label px-3 py-2 text-sm leading-relaxed">
            No other note links here yet.
          </p>
        ) : (
          <ul className="py-2">
            {backlinks.map((doc) => (
              <li key={doc.id}>
                <NoteLink
                  noteId={doc.id}
                  className="text-muted-foreground hover:text-foreground mx-1.5 flex items-center gap-1.5 rounded-lg px-2 py-1 text-base transition-colors hover:bg-glass"
                >
                  <CornerDownLeftIcon
                    className="size-3 shrink-0 opacity-50"
                    strokeWidth={1.5}
                  />
                  <span className="truncate">{doc.title}</span>
                </NoteLink>
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>
    </div>
  );
}
