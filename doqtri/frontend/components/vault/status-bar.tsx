"use client";

import { CheckIcon, Loader2Icon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useEditorStats } from "@/components/vault/vault-status";

export type SaveState = "idle" | "saving" | "saved" | "error";

const SAVE_LABEL: Record<SaveState, string> = {
  idle: "",
  saving: "Saving…",
  saved: "Saved",
  error: "Save failed",
};

export function StatusBar({
  noteCount,
  workspaceName,
  wordCount,
  saveState = "idle",
  onRetrySave,
  trailing,
  className,
}: {
  noteCount: number;
  /** The workspace the vault shows; its notes are what `noteCount` counts. */
  workspaceName?: string;
  wordCount?: number;
  saveState?: SaveState;
  /** Offered beside "Save failed" as a Retry button that saves at once. */
  onRetrySave?: (() => void) | null;
  trailing?: React.ReactNode;
  className?: string;
}) {
  return (
    <footer
      className={cn(
        "bg-sidebar border-border text-label flex h-7 shrink-0 items-center gap-4 border-t px-3 text-[11px] select-none",
        className,
      )}
    >
      {workspaceName ? (
        <span className="max-w-48 truncate" data-testid="status-workspace" title={`Workspace: ${workspaceName}`}>
          {workspaceName}
        </span>
      ) : null}
      <span className="tabular-nums">
        {noteCount} {noteCount === 1 ? "note" : "notes"}
      </span>
      {wordCount !== undefined && <EditorCounts wordCount={wordCount} />}
      {saveState !== "idle" && (
        <span
          className={cn(
            "flex items-center gap-1 outline-none",
            saveState === "error"
              ? "text-destructive"
              : saveState === "saved"
                ? "text-muted-foreground [&_svg]:text-success"
                : undefined,
          )}
          role="status"
          // Takes focus from Retry, whose button goes once the save lands.
          tabIndex={-1}
        >
          {saveState === "saved" ? <CheckIcon className="size-3" strokeWidth={2.25} aria-hidden /> : null}
          {saveState === "saving" ? <Loader2Icon className="size-3 animate-spin" aria-hidden /> : null}
          {SAVE_LABEL[saveState]}
          {saveState === "error" && onRetrySave ? (
            <>
              <span aria-hidden>·</span>
              <Button
                variant="link"
                aria-label="Retry saving"
                className="text-destructive h-auto p-0 text-[11px] underline"
                onClick={(e) => {
                  e.currentTarget.closest<HTMLElement>('[role="status"]')?.focus();
                  onRetrySave();
                }}
              >
                Retry
              </Button>
            </>
          ) : null}
        </span>
      )}
      <span className="ml-auto">Doqtri Dark</span>
      {trailing}
    </footer>
  );
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * Words, characters and the caret's line and column, as Word's status bar
 * shows them: with text selected, the selection's counts of the whole.
 */
function EditorCounts({ wordCount: fallback }: { wordCount: number }) {
  const stats = useEditorStats();
  const selection = stats?.selection;
  // The editor's count of the rendered text, once it has one.
  const wordCount = stats?.words ?? fallback;
  return (
    <>
      <span className="tabular-nums" data-testid="status-words">
        {selection
          ? `${selection.words.toLocaleString()} of ${plural(wordCount, "word", "words")}`
          : plural(wordCount, "word", "words")}
      </span>
      {stats ? (
        <>
          <span className="tabular-nums" data-testid="status-chars">
            {selection
              ? `${selection.chars.toLocaleString()} of ${plural(stats.chars, "character", "characters")}`
              : plural(stats.chars, "character", "characters")}
          </span>
          <span className="tabular-nums" data-testid="status-cursor" title={`Line ${stats.line}, column ${stats.col}`}>
            Ln {stats.line}, Col {stats.col}
          </span>
        </>
      ) : null}
    </>
  );
}
