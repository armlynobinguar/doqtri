/** Strips a trailing file extension. */
function stripExtension(filename: string): string {
  return filename.replace(/\.[^./\\]+$/, "");
}

/**
 * The title is what the graph resolves [[links]] against, so it matters that
 * it reads like something a person would link to. The document's own first
 * `#` heading is the best candidate; the filename is the fallback.
 */
export function deriveTitle(markdown: string, filename: string): string {
  for (const line of markdown.split("\n")) {
    const match = /^#\s+(.+?)\s*#*\s*$/.exec(line.trim());
    if (match) {
      const heading = match[1]
        // A heading that is itself a wikilink should not keep its brackets.
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, alias) =>
          alias ?? target,
        )
        .trim();
      if (heading.length > 0) return heading;
    }
  }

  const fromFilename = stripExtension(filename).trim();
  return fromFilename.length > 0 ? fromFilename : "Untitled";
}

/**
 * Titles are the graph's join key, so duplicates would make [[links]]
 * ambiguous. Appends a counter until the title is unique within `taken`.
 * Comparison matches buildGraph: case- and trim-insensitive.
 */
export function uniqueTitle(title: string, taken: string[]): string {
  const normalize = (value: string) => value.trim().toLowerCase();
  const used = new Set(taken.map(normalize));
  if (!used.has(normalize(title))) return title;

  let counter = 2;
  while (used.has(normalize(`${title} ${counter}`))) counter += 1;
  return `${title} ${counter}`;
}

/** The longest title a note can be given, by creation or by rename. */
export const MAX_TITLE_LENGTH = 120;

/**
 * Whether `title` holds a line break, tab or other control character. A
 * title is one line: it becomes the note's `# <title>` heading (DOQ-35), where
 * a line break would add headings and move the ones after it.
 */
export function hasControlCharacters(title: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(title);
}

/** Why a title with control characters is refused. */
export const TITLE_ONE_LINE = "A title is one line of text, without line breaks or control characters";

/**
 * Whether `title` would collide with one of `taken`, under the same
 * case- and trim-insensitive comparison as uniqueTitle. A rename passes the
 * other notes' titles only, so changing just the case of a title is allowed.
 */
export function isTitleTaken(title: string, taken: string[]): boolean {
  const normalize = (value: string) => value.trim().toLowerCase();
  const wanted = normalize(title);
  return taken.some((other) => normalize(other) === wanted);
}

/**
 * Why a rename to `title` is refused before any request, in the routes' own
 * words, or null: a title that is not one line, or one another note has
 * (`others`, every other note's title). The rename dialog and the title bar
 * show it next to the field.
 */
export function renameRefusal(title: string, others: string[]): string | null {
  if (hasControlCharacters(title)) return TITLE_ONE_LINE;
  if (isTitleTaken(title, others)) return `Another note is already called “${title}”`;
  return null;
}

/** The browser tab's title for a note, e.g. "Q3 plan · Doqtri" (DOQ-78). */
export function noteTabTitle(title: string, suffix = ""): string {
  return `${title}${suffix} · Doqtri`;
}
