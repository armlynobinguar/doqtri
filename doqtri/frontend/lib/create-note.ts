import { fetchOrNoResponse, isNoAnswer, NoResponseError, readJson } from "@/lib/no-response";

/** The text of a note made without a template: the route's default, and what the browser shows first. */
export const STARTER_NOTE = [
  "## Overview",
  "",
  "Write like Obsidian. Headings become the mindmap. Link ideas with [[wikilinks]].",
  "",
  "## Next",
  "",
].join("\n");

/**
 * Creates a note through the API: `markdown` is its whole text (its title is
 * never part of it, D-121). Returns the title the server gave it.
 *
 * `id` is made by the browser (DOQ-95), so asking again after a lost answer
 * cannot make a second note. `workspaceId` is the workspace the vault was
 * showing (WP-1.7); the server checks the caller may add notes there. Throws
 * the server's refusal, or NoResponseError when no answer came, in which
 * case the note may exist.
 */
export async function createNote(note: {
  id: string;
  title: string;
  markdown: string;
  workspaceId: string;
}): Promise<{ title: string }> {
  const res = await fetchOrNoResponse("/api/notes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: note.id, title: note.title, body: note.markdown, workspaceId: note.workspaceId }),
  });
  const payload = (await readJson(res)) as { error?: string; title?: string } | null;
  if (isNoAnswer(res.status, payload)) throw new NoResponseError();
  if (!res.ok || typeof payload?.title !== "string") {
    throw new Error(payload?.error ?? `Could not create note (${res.status})`);
  }
  return { title: payload.title };
}

/** Runs `send` until it is answered; `wait` decides when to try again after the nth lost answer. */
export async function untilAnswered<T>(send: () => Promise<T>, wait: (failures: number) => Promise<void>): Promise<T> {
  for (let failures = 1; ; failures += 1) {
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof NoResponseError)) throw error;
      await wait(failures);
    }
  }
}
