"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { encodeMentions, mentionAt, suggestPeople, type Person } from "@/lib/comments/mentions";
import { cn } from "@/lib/utils";
import { writeFailureMessage } from "@/lib/write-outcome";

/** The database's limit on a stored comment (note_comments.body). */
const MAX_BODY = 4000;

/**
 * Where a comment is written: a new one, a reply or an edit. Typing @ offers
 * the workspace's members; what is sent names them by id (lib/comments/mentions.ts).
 * The text is only cleared once it was saved.
 */
export function CommentComposer({
  people,
  handles,
  label,
  submitLabel,
  initial = "",
  autoFocus = false,
  onSubmit,
  onCancel,
}: {
  people: readonly Person[];
  handles: ReadonlyMap<string, string>;
  /** What the field is for; its accessible name and placeholder. */
  label: string;
  submitLabel: string;
  initial?: string;
  autoFocus?: boolean;
  /** Saves the stored form of the text; throws with the reason when it could not. */
  onSubmit: (body: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [text, setText] = useState(initial);
  const [caret, setCaret] = useState(initial.length);
  const [active, setActive] = useState(0);
  // The @ whose list was closed with Escape, until another one is typed.
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const listId = useId();

  const typing = mentionAt(text, caret);
  const offered = typing && typing.start !== dismissed ? suggestPeople(people, handles, typing.query) : [];
  const picked = Math.min(active, offered.length - 1);
  const body = encodeMentions(text, handles).trim();
  const tooLong = body.length > MAX_BODY;

  function pick(person: Person) {
    if (!typing) return;
    const insert = `@${handles.get(person.userId)} `;
    const end = typing.start + insert.length;
    setText(text.slice(0, typing.start) + insert + text.slice(caret).replace(/^ /, ""));
    setCaret(end);
    setActive(0);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(end, end);
    });
  }

  async function submit() {
    if (!body || tooLong || busy) return;
    setBusy(true);
    try {
      await onSubmit(body);
      setText("");
      setCaret(0);
    } catch (error) {
      toast.error(writeFailureMessage(error, "The comment could not be saved"));
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    } else if (offered.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setActive((picked + (event.key === "ArrowDown" ? 1 : offered.length - 1)) % offered.length);
    } else if (offered.length > 0 && (event.key === "Enter" || event.key === "Tab")) {
      event.preventDefault();
      pick(offered[picked]);
    } else if (event.key === "Escape") {
      if (offered.length > 0) setDismissed(typing!.start);
      else if (onCancel) onCancel();
      else return;
      event.stopPropagation();
    }
  }

  return (
    <div className="grid gap-1.5">
      <Textarea
        ref={field}
        value={text}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={label}
        aria-autocomplete="list"
        aria-controls={offered.length > 0 ? listId : undefined}
        aria-activedescendant={offered.length > 0 ? `${listId}-${picked}` : undefined}
        aria-invalid={tooLong || undefined}
        className="min-h-14 max-h-52 px-2.5 py-1.5 md:text-sm/[calc(18/12)]"
        onChange={(event) => {
          setText(event.target.value);
          setCaret(event.target.selectionStart);
          setActive(0);
          setDismissed(null);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
      />
      {offered.length > 0 ? (
        <ul id={listId} role="listbox" aria-label="Members" className="glass grid rounded-xl p-1 text-sm" data-testid="mention-list">
          {offered.map((person, i) => (
            <li
              key={person.userId}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === picked}
              // Before blur, so the field keeps its focus and caret.
              onPointerDown={(event) => {
                event.preventDefault();
                pick(person);
              }}
              onPointerEnter={() => setActive(i)}
              className={cn("flex min-w-0 cursor-pointer items-baseline gap-2 rounded-lg px-2 py-1 pointer-coarse:py-2", i === picked && "bg-glass-strong")}
            >
              <span className="text-foreground shrink-0">@{handles.get(person.userId)}</span>
              <span className="text-muted-foreground min-w-0 truncate text-xs">{person.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {tooLong ? (
        <p role="alert" className="text-destructive text-xs">
          That&apos;s {(body.length - MAX_BODY).toLocaleString()} characters too long.
        </p>
      ) : null}
      {text.trim() || onCancel ? (
        <div className="flex justify-end gap-1.5">
          {onCancel ? (
            <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
          <Button type="button" size="xs" loading={busy} disabled={!body || tooLong} title="Ctrl or ⌘ + Enter" onClick={() => void submit()}>
            {submitLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
