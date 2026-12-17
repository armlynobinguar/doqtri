import { STARTER_NOTE } from "@/lib/create-note";
import type { UnsavedText } from "@/lib/note-store";
import type { NoteTemplate } from "@/lib/templates";
import { uniqueTitle } from "@/lib/title";

/** Points every `[[wanted]]` link at the title the copy actually got. */
export function relink(body: string, renamed: ReadonlyMap<string, string>): string {
  let out = body;
  for (const [wanted, got] of renamed) {
    if (wanted !== got) out = out.split(`[[${wanted}]]`).join(`[[${got}]]`);
  }
  return out;
}

/** A note the browser shows before the server has it (DOQ-95). */
export type NewNote = {
  id: string;
  /** The title asked for. */
  wanted: string;
  /** The title the server is expected to give it, shown meanwhile. */
  title: string;
  /** The text as written, its links naming wanted titles. */
  body: string;
  /** The text shown, its links naming expected titles. */
  markdown: string;
};

/**
 * The notes "New note" or "Use template" makes, the one to open last: a
 * template's linked notes come first, so later links can name the titles the
 * earlier ones got. `taken` is every title listed in the workspace.
 */
export function planNotes(
  template: Pick<NoteTemplate, "title" | "body" | "linkedNotes"> | undefined,
  taken: string[],
): NewNote[] {
  const { title, body, linkedNotes = [] } = template ?? { title: "Untitled", body: STARTER_NOTE };
  const used = [...taken];
  const expected = new Map<string, string>();
  return [...linkedNotes, { title, body }].map((note) => {
    const planned: NewNote = {
      id: crypto.randomUUID(),
      wanted: note.title,
      title: uniqueTitle(note.title, used),
      body: note.body,
      markdown: relink(note.body, expected),
    };
    used.push(planned.title);
    expected.set(note.title, planned.title);
    return planned;
  });
}

/** What the server made of a new note. */
export type CreatedNote = {
  title: string;
  markdown: string;
  /** Expected title → the one given, where they differ: links typed meanwhile follow it (relink). */
  retitled: ReadonlyMap<string, string>;
};

/**
 * Creates planned notes in order, each linking to the titles the server gave
 * the ones before it. Safe to run again: the ids stay the same.
 */
export async function sendNotes(
  notes: NewNote[],
  create: (note: { id: string; title: string; markdown: string }) => Promise<{ title: string }>,
): Promise<Map<string, CreatedNote>> {
  const given = new Map<string, string>();
  const retitled = new Map<string, string>();
  const created = new Map<string, CreatedNote>();
  for (const { id, wanted, title: expected, body } of notes) {
    const markdown = relink(body, given);
    const { title } = await create({ id, title: wanted, markdown });
    given.set(wanted, title);
    if (title !== expected) retitled.set(expected, title);
    created.set(id, { title, markdown, retitled });
  }
  return created;
}

/** A new note on its way to the server, as the vault's note store holds it. */
export type NoteCreation = {
  /** Changes once, before `done` settles. */
  state: "pending" | "created" | "refused";
  /** What was created, or null when it was refused. */
  readonly done: Promise<CreatedNote | null>;
  /** The text it was made with, as shown. */
  readonly markdown: string;
  /** Text typed before the note existed, while no editor holds it. */
  kept?: UnsavedText;
  /** The last title typed before the note existed. */
  title?: string;
  /** Gives the note the title typed, when a refused note turns out to exist. */
  readonly rename: (note: { id: string; title: string }, typed: string) => void;
};
