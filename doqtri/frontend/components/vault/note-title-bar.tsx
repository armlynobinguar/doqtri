"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { MAX_TITLE_LENGTH } from "@/lib/title";
import { NoteChangePendingError } from "@/components/vault/note-overlay";

/**
 * The note's title, set like a document title above its text (D-121): the
 * size and weight a `#` heading has in the editor (live-editor/theme.ts), on
 * the text's own column. Shared by the title bar and the demo's read-only
 * heading, inside `.doqtri-editor`, whose variables it reads.
 */
export const NOTE_TITLE_TEXT =
  "text-foreground text-[calc(var(--lp-font-size)*1.75)] leading-[1.3] font-bold tracking-[-0.015em]";

/** The title's place: the width and side padding of the editor's text column. */
export const NOTE_TITLE_COLUMN = "mx-auto w-full max-w-[46rem] px-[var(--lp-pad-x)] pt-5";

/**
 * The open note's title bar (D-121). `documents.title` is the one place a
 * note's title lives; the note's text neither holds nor follows it.
 *
 * It shows `title`, the note's title through the vault's pending renames, so
 * a rename from the explorer shows here at once, unless something else is
 * typed in the field: that is never overwritten. Enter (focus then moves to
 * the text) or leaving the field renames through `onRename`, the explorer's
 * own rename, so the row, the tab and the mindmap's root change in the same
 * frame; the window losing focus does not count as leaving. Escape, a blank
 * field or the title unchanged puts the title back and renames nothing. A
 * title another note has is refused by `onRename` before any request: its
 * message shows under the field, and the field goes back to the title. While
 * a rename of the note is still on its way, another one is refused the same
 * way, but what was typed stays, to try again. Any later refusal is the
 * explorer's toast, and the title comes back with the vault's overlay.
 * Closing the note (New note, Back) with a title still being typed is
 * leaving the field too.
 *
 * `readOnly` (a conflict, the lock held elsewhere or loading, a viewer)
 * shows the title without letting it be changed.
 */
export function NoteTitleBar({
  title,
  readOnly,
  onRename,
  onDone,
  startHere = false,
}: {
  title: string;
  readOnly: boolean;
  /** Puts focus here with the title selected, so a new note can be named by typing (DOQ-95). */
  startHere?: boolean;
  /** Renames the note; throws, renaming nothing, when the title is taken. */
  onRename: (title: string) => void;
  /** Enter: where focus goes next (the start of the text). */
  onDone?: () => void;
}) {
  const field = useNoteTitleField({ title, readOnly, onRename, onDone });
  const input = useRef<HTMLInputElement>(null);
  const [starts] = useState(startHere);
  useEffect(() => {
    if (!starts) return;
    input.current?.focus();
    input.current?.select();
  }, [starts]);
  // A new note ready to be typed over stays so when the server gives it
  // another title: setting the value drops the selection.
  const allSelected = useRef(false);
  useEffect(() => {
    // Not onSelect: React does not report a selection made by code.
    const onSelectionChange = () => {
      const el = input.current;
      if (el && el === document.activeElement) {
        allSelected.current = el.selectionStart === 0 && el.selectionEnd === el.value.length;
      }
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);
  useLayoutEffect(() => {
    const el = input.current;
    if (el && el === document.activeElement && allSelected.current && el.value === title) el.select();
  }, [title]);

  return (
    <div className={NOTE_TITLE_COLUMN}>
      <input
        ref={input}
        type="text"
        aria-label="Note title"
        data-testid="note-title"
        // Escape here only puts the title back; it does not leave full screen.
        data-note-title=""
        value={field.value}
        maxLength={MAX_TITLE_LENGTH}
        readOnly={readOnly}
        spellCheck={false}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(event) => field.change(event.target.value)}
        onFocus={field.focus}
        onBlur={(event) => field.blur(event.currentTarget.value)}
        onKeyDown={(event) => {
          const target = event.currentTarget;
          const handled = field.keyDown({
            key: event.key,
            value: target.value,
            isComposing: event.nativeEvent.isComposing,
            keyCode: event.keyCode,
            blur: () => target.blur(),
          });
          if (handled) event.preventDefault();
        }}
        aria-invalid={field.error ? true : undefined}
        aria-describedby={field.error ? "note-title-error" : undefined}
        className={cn(
          NOTE_TITLE_TEXT,
          "placeholder:text-label caret-foreground w-full min-w-0 truncate rounded-none border-0 bg-transparent p-0 outline-none",
          readOnly && "cursor-default",
        )}
      />
      {field.error ? (
        <p id="note-title-error" role="alert" className="text-muted-foreground mt-1 text-sm">
          {field.error}
        </p>
      ) : null}
    </div>
  );
}

/** A key pressed in the field, as much of it as the field reads. */
export type TitleFieldKey = {
  key: string;
  /** What the field holds as the key goes down. */
  value: string;
  isComposing: boolean;
  /** 229 while an input method has the key (Safari's last one has isComposing false). */
  keyCode?: number;
  /** Takes focus out of the field. */
  blur: () => void;
};

/**
 * The title bar's field, apart from its markup, so its rules can be tested
 * without a DOM: what it shows, and when it renames. See NoteTitleBar.
 */
export function useNoteTitleField({
  title,
  readOnly,
  onRename,
  onDone,
  hasFocus = pageHasFocus,
}: {
  title: string;
  readOnly: boolean;
  onRename: (title: string) => void;
  onDone?: () => void;
  /** Whether the page has focus, for a blur that is only the window losing it. */
  hasFocus?: () => boolean;
}) {
  const [value, setValue] = useState(title);
  // The title `value` was last set from, to tell an edit from a new title.
  const [shown, setShown] = useState(title);
  const [error, setError] = useState<string | null>(null);
  // Enter already renamed: the blur that follows (focus moving to the text)
  // must not rename again with the title from before that render.
  const committedRef = useRef(false);

  // A new title from outside (a rename from the explorer, or this one landing
  // or refused) replaces the field, unless something else is typed there.
  if (shown !== title) {
    setShown(title);
    if (value === shown) setValue(title);
    // A message about the title before is out of date.
    setError(null);
  }
  // A copy that turned read-only mid-edit drops what was typed.
  if (readOnly && value !== title) setValue(title);

  /** Renames to `typed`; false when it has to wait for a rename still on its way. */
  const commit = (typed: string): boolean => {
    const next = typed.trim();
    if (!next || next === title) {
      setValue(title);
      return true;
    }
    try {
      onRename(next);
      setValue(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not rename note");
      // Not yet, rather than no: what was typed stays, to try again.
      if (e instanceof NoteChangePendingError) return false;
      setValue(title);
    }
    return true;
  };

  const closing = useRef<() => void>(() => {});
  useEffect(() => {
    closing.current = () => {
      const next = value.trim();
      if (readOnly || !next || next === title) return;
      try {
        onRename(next);
      } catch {
        // Refused, with no field left to say so: the title stays as it was.
      }
    };
  });
  useEffect(() => () => closing.current(), []);

  return {
    value,
    error,
    change(next: string) {
      committedRef.current = false;
      setValue(next);
      setError(null);
    },
    focus() {
      committedRef.current = false;
    },
    /** Leaving the field, holding `typed` (read off the field: a change may not have rendered yet). */
    blur(typed: string) {
      // Another window or tab came to the front: the field is still where the
      // user left it, half typed perhaps. It renames on the next real blur.
      if (!hasFocus()) return;
      if (committedRef.current) {
        committedRef.current = false;
        return;
      }
      if (!readOnly) commit(typed);
    },
    /** Whether the key was the field's: the caller then prevents its default. */
    keyDown(event: TitleFieldKey): boolean {
      if (event.isComposing || event.keyCode === 229) return false;
      if (event.key === "Enter") {
        // Renames here, whether or not focus can move on (the text is not
        // focusable in the Reading view), and not again on the blur after.
        // A rename still on its way keeps the field, and the focus, as typed.
        if (!readOnly && !commit(event.value)) return true;
        committedRef.current = true;
        if (onDone) onDone();
        else event.blur();
        return true;
      }
      if (event.key === "Escape") {
        setValue(title);
        setError(null);
        return true;
      }
      return false;
    },
  };
}

function pageHasFocus(): boolean {
  return typeof document === "undefined" || document.hasFocus();
}
