"use client";

import { createContext, useCallback, useContext, useEffect, useRef } from "react";
import { toast } from "sonner";
import type { RenameNote, RunChange } from "@/components/vault/note-overlay";
import { useNoteStore } from "@/components/vault/note-store";
import { createNote, untilAnswered } from "@/lib/create-note";
import { scheduleRetry } from "@/lib/save-retry";
import { sendNotes, type NewNote, type NoteCreation } from "@/lib/template-notes";
import type { NoteTemplate } from "@/lib/templates";

type CreateNotes = (notes: NewNote[], workspaceId: string) => void;

/**
 * Makes planned notes (planNotes()): they show, and the last one opens, at
 * once, and the requests follow (DOQ-95).
 *
 * A request that gets no answer is sent again, under the same ids, until it
 * is answered; the notes stay open meanwhile. A refusal takes the notes off
 * the screen again, and its toast holds what was typed: Retry opens them as
 * they were.
 */
export function useCreateNotes({ run, rename }: { run: RunChange; rename: RenameNote }): CreateNotes {
  const store = useNoteStore();
  // For Retry, which runs long after the render that made it.
  const latest = useRef({ store, rename });
  useEffect(() => {
    latest.current = { store, rename };
  }, [store, rename]);
  // One set of notes at a time, so two quick New notes get their titles in order.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  return useCallback<CreateNotes>(
    (notes, workspaceId) => {
      const main = notes[notes.length - 1];
      const toastId = `create-${main.id}`;

      const lostAnswer = (failures: number) =>
        new Promise<void>((resolve) => {
          const cancel = scheduleRetry(failures, resolve);
          toast.warning(`Could not reach doqtri, so “${main.title}” isn't saved yet. Keep this tab open.`, {
            id: toastId,
            duration: Infinity,
            action: {
              label: "Retry",
              onClick: (event) => {
                // Stays until an answer comes.
                event.preventDefault();
                cancel();
                resolve();
              },
            },
          });
        });

      const renameTyped: NoteCreation["rename"] = (note, typed) => {
        try {
          latest.current.rename(note, typed);
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "Could not rename note");
        }
      };

      const start = () => {
        const { store } = latest.current;
        if (!store) return;
        const sent = queue.current.then(() =>
          sendNotes(notes, (note) => untilAnswered(() => createNote({ ...note, workspaceId }), lostAnswer)),
        );
        queue.current = sent.catch(() => {});
        const settled = store.create(notes, workspaceId, sent, renameTyped);

        const now = new Date().toISOString();
        for (const { id, title, markdown } of notes) {
          const note = { id, title, markdown, version: 1, mindmap: null, created_at: now, updated_at: now };
          run(
            { kind: "create", id, note, workspaceId },
            async () => (await settled).get(id)?.title,
            // Told once for all of them, below.
            () => {},
          );
          const typed = store.creation(id)?.title;
          if (typed) renameTyped({ id, title }, typed);
        }

        settled.then(
          (created) => {
            toast.dismiss(toastId);
            const title = store.creation(main.id)?.title ?? created.get(main.id)?.title ?? main.title;
            const linked = notes.length - 1;
            toast.success(linked ? `Created “${title}” and ${linked} linked notes` : `Created “${title}”`);
          },
          (error: unknown) => {
            toast.error(error instanceof Error ? error.message : "Could not create note", {
              id: toastId,
              duration: Infinity,
              closeButton: true,
              onDismiss: () => store.forget(notes.map((note) => note.id)),
              action: (
                <>
                  <button type="button" data-button data-cancel onClick={copyText}>
                    Copy text
                  </button>
                  <button
                    type="button"
                    data-button
                    data-action
                    onClick={() => {
                      start();
                      toast.dismiss(toastId);
                    }}
                  >
                    Retry
                  </button>
                </>
              ),
            });
          },
        );
      };

      // For a refusal that Retry cannot get past, such as a role taken away.
      const copyText = () => {
        const { store } = latest.current;
        const text = notes.map(
          ({ id, markdown }) => (store?.creation(id)?.kept ?? store?.unsaved.get(id))?.text ?? markdown,
        );
        // navigator.clipboard is missing outside a secure context; that throws here.
        Promise.resolve()
          .then(() => navigator.clipboard.writeText(text.join("\n\n")))
          .then(
            () => toast.success("Your text is copied."),
            () => toast.error("Couldn't copy the text. Try Retry instead."),
          );
      };

      start();
    },
    [run],
  );
}

const CreateNoteContext = createContext<((template?: NoteTemplate) => void) | null>(null);

export const CreateNoteProvider = CreateNoteContext.Provider;

/** The vault's New note, blank or from a template; null outside the vault shell. */
export function useCreateNote(): ((template?: NoteTemplate) => void) | null {
  return useContext(CreateNoteContext);
}
