/** Links to one thread in a note (WP-1.7): the mentions inbox opens the note at it. */

const HASH = /^#comment-([0-9a-f-]{36})$/;

export const threadHref = (docId: string, threadId: string) => `/vault/${docId}#comment-${threadId}`;

/** The thread the page's address names, if any. */
export function linkedThread(): string | null {
  return typeof window === "undefined" ? null : (HASH.exec(window.location.hash)?.[1] ?? null);
}
