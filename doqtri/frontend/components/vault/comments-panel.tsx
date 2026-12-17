"use client";

import { useMemo, useState } from "react";
import { MessageSquareIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FilterChips } from "@/components/ui/filter-chips";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CommentComposer } from "@/components/vault/comment-composer";
import { CommentThreadCard } from "@/components/vault/comment-thread";
import { PanelSection } from "@/components/vault/panel-section";
import type { NoteComments } from "@/hooks/use-comments";
import { startThread } from "@/lib/comments/client";
import { linkedThread } from "@/lib/comments/link";
import { headingsOf } from "@/lib/node-remap";

/**
 * A note's comments (WP-1.7): a thread per question, on the note or on one of
 * its headings. `place` is the node new comments go to, and the one the list
 * is narrowed to: picked here or from the mindmap above.
 */
export function CommentsPanel({
  title,
  markdown,
  notes,
  place,
  onPlace,
}: {
  title: string;
  markdown: string;
  notes: NoteComments;
  place: string;
  onPlace: (nodeId: string) => void;
}) {
  const { docId, threads, people, handles, state, reload } = notes;
  const [show, setShow] = useState<"open" | "resolved">("open");
  const [linked] = useState(linkedThread);
  const headings = useMemo(() => headingsOf(title, markdown), [title, markdown]);
  // A heading picked and since deleted falls back to the whole note.
  const at = headings.find((h) => h.id === place);

  const here = at ? threads.filter((t) => t.nodeId === at.id && !t.detached) : threads;
  const open = here.filter((t) => !t.resolvedAt);
  const resolved = here.filter((t) => t.resolvedAt);
  // A linked thread shows whether or not it was resolved since.
  const listed = show === "open" ? here.filter((t) => !t.resolvedAt || t.id === linked) : resolved;

  return (
    <PanelSection
      icon={<MessageSquareIcon />}
      title="Comments"
      testId="comments-panel"
      action={state === "ready" ? <span className="text-label text-xs tabular-nums">{threads.filter((t) => !t.resolvedAt).length}</span> : null}
    >
      {state === "failed" ? (
        <div className="grid justify-items-start gap-2">
          <p className="text-muted-foreground text-sm">Comments couldn&apos;t be loaded.</p>
          <Button type="button" size="xs" variant="outline" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      ) : state === "loading" ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : (
        <>
          <Select
            value={at?.id ?? "root"}
            onValueChange={(next) => next && onPlace(next as string)}
            items={{ root: "Whole note", ...Object.fromEntries(headings.map((h) => [h.id, h.label])) }}
          >
            <SelectTrigger aria-label="Comment on" className="h-8 w-full text-sm max-lg:h-10 max-lg:text-[16px]/[calc(24/16)]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="root">Whole note</SelectItem>
              {headings.map((h) => (
                <SelectItem key={h.id} value={h.id}>
                  {h.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <CommentComposer
            key={at?.id ?? "root"}
            people={people}
            handles={handles}
            label={at ? `Comment on “${at.label}”` : "Comment, or @mention someone"}
            submitLabel="Comment"
            onSubmit={async (body) => {
              await startThread(docId, { nodeId: at?.id ?? "root", label: at?.label ?? "" }, body);
              setShow("open");
              await reload();
            }}
          />
          {resolved.length > 0 ? (
            <FilterChips
              label="Show threads"
              value={show}
              onValueChange={setShow}
              options={[
                { value: "open", label: `Open ${open.length}` },
                { value: "resolved", label: `Resolved ${resolved.length}` },
              ]}
            />
          ) : null}
          {listed.length === 0 ? (
            <p className="text-label text-sm leading-relaxed">
              {at ? "Nothing open on this heading." : show === "open" && threads.length > 0 ? "Every thread is resolved." : "No comments yet."}
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-2">
              {listed.map((thread) => (
                <CommentThreadCard key={thread.id} thread={thread} notes={notes} highlighted={thread.id === linked} />
              ))}
            </ul>
          )}
        </>
      )}
    </PanelSection>
  );
}
