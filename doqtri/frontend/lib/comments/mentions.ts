import { shortAddress } from "@/lib/market";

/**
 * @mentions in comments (WP-1.7). Pure and browser-safe.
 *
 * A stored comment names people as `@{<user id>}`, and the database takes
 * the mentions from there (backend migration 20261217100000). People write
 * and read a handle instead: the part of an email before the @, or a
 * shortened wallet. Where two members share one, both use their whole label.
 */

/** A member of the note's workspace, as workspace_roster() names them. */
export type Person = { userId: string; label: string | null };

/** Someone who wrote or was mentioned here, and has since left the workspace. */
export const FORMER_MEMBER = "former member";

const TOKEN = /@\{([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\}/g;
const WALLET = /^[GC][A-Z2-7]{55}$/;

function shortName(label: string): string {
  return WALLET.test(label) ? shortAddress(label) : label.split("@")[0];
}

/** Each member's handle, without the @. Members with no label can't be mentioned. */
export function handlesOf(people: readonly Person[]): Map<string, string> {
  const taken = new Map<string, number>();
  for (const { label } of people) if (label) taken.set(shortName(label).toLowerCase(), (taken.get(shortName(label).toLowerCase()) ?? 0) + 1);
  return new Map(
    people.flatMap(({ userId, label }) => {
      if (!label) return [];
      const name = shortName(label);
      return [[userId, taken.get(name.toLowerCase())! > 1 ? label : name] as const];
    }),
  );
}

/** Whether a mention may start at `i`: an @ inside a word is an email address. */
const startsMention = (text: string, i: number) => text[i] === "@" && (i === 0 || !/[\w@.+-]/.test(text[i - 1]));

/** Whether a handle ends here, rather than being the start of a longer name. */
const endsHandle = (rest: string) => !/^[.+-]?\w/.test(rest);

/** What someone typed, with every `@handle` that names a member stored as that member. */
export function encodeMentions(text: string, handles: ReadonlyMap<string, string>): string {
  const longestFirst = [...handles].sort((a, b) => b[1].length - a[1].length);
  let out = "";
  for (let i = 0; i < text.length; ) {
    const hit = startsMention(text, i)
      ? longestFirst.find(([, handle]) => {
          const end = i + 1 + handle.length;
          return text.slice(i + 1, end).toLowerCase() === handle.toLowerCase() && endsHandle(text.slice(end));
        })
      : undefined;
    out += hit ? `@{${hit[0]}}` : text[i];
    i += hit ? 1 + hit[1].length : 1;
  }
  return out;
}

/** A stored comment as its author edits it. Someone who has left stays as stored, so saving loses nobody. */
export function decodeMentions(body: string, handles: ReadonlyMap<string, string>): string {
  return body.replace(TOKEN, (token, id: string) => (handles.has(id) ? `@${handles.get(id)}` : token));
}

export type BodyPart = { text: string } | { userId: string; name: string };

/** A stored comment in pieces, to show. */
export function bodyParts(body: string, handles: ReadonlyMap<string, string>): BodyPart[] {
  const parts: BodyPart[] = [];
  let at = 0;
  for (const match of body.matchAll(TOKEN)) {
    if (match.index > at) parts.push({ text: body.slice(at, match.index) });
    parts.push({ userId: match[1], name: handles.get(match[1]) ?? FORMER_MEMBER });
    at = match.index + match[0].length;
  }
  if (at < body.length) parts.push({ text: body.slice(at) });
  return parts;
}

/** The handle being typed at the caret: where its @ is and what follows it. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const start = text.lastIndexOf("@", caret - 1);
  if (start === -1 || !startsMention(text, start)) return null;
  const query = text.slice(start + 1, caret);
  return /\s/.test(query) || query.length > 60 ? null : { start, query };
}

/** Members to offer for `query`: names that start with it, then ones that contain it. */
export function suggestPeople(people: readonly Person[], handles: ReadonlyMap<string, string>, query: string, limit = 6): Person[] {
  const q = query.toLowerCase();
  const rank = (p: Person) => {
    const handle = handles.get(p.userId)?.toLowerCase();
    if (handle === undefined) return -1;
    return handle.startsWith(q) ? 0 : handle.includes(q) || p.label!.toLowerCase().includes(q) ? 1 : -1;
  };
  return people
    .filter((p) => rank(p) !== -1)
    .sort((a, b) => rank(a) - rank(b) || handles.get(a.userId)!.localeCompare(handles.get(b.userId)!))
    .slice(0, limit);
}
