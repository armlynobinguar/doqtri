/**
 * File names for a vault export. A note's file is named after its title, so
 * the folder opens in Obsidian and [[wikilinks]] between notes still resolve
 * there; only what a file system refuses is changed.
 *
 * Pure, so the server and the tests share it.
 */

/** Bytes a name may take before its suffix: file systems stop at 255. */
const MAX_NAME_BYTES = 200;

/** Refused by Windows, plus control characters and invisible direction marks that disguise a name. */
const UNSAFE = /[<>:"/\\|?*\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g;

/** Device names Windows reserves whatever the extension. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** `text` cut to `max` UTF-8 bytes, never inside a character. */
function cutToBytes(text: string, max: number): string {
  const encoder = new TextEncoder();
  let bytes = 0;
  let out = "";
  for (const char of text) {
    bytes += encoder.encode(char).length;
    if (bytes > max) break;
    out += char;
  }
  return out;
}

/** `text` as a name any common file system accepts, without an extension. */
export function safeName(text: string, fallback: string): string {
  const cleaned = text.normalize("NFC").replace(UNSAFE, "-").replace(/\s+/g, " ").trim();
  // A leading dot hides the file; Windows drops trailing dots and spaces.
  const name = cutToBytes(cleaned.replace(/^[. ]+/, ""), MAX_NAME_BYTES).replace(/[. ]+$/, "");
  if (!name) return fallback;
  return RESERVED.test(name) ? `_${name}` : name;
}

/** Titles compare like this in the vault, and file names do on Windows and macOS. */
const key = (value: string) => value.normalize("NFC").toLowerCase();

/**
 * One distinct `.md` name per title, in the order given. Titles are unique in
 * a workspace but their cleaned names may not be ("a/b" and "a:b"), so later
 * ones get a counter. A title that needed no cleaning claims its name first:
 * [[links]] to it keep resolving to its own file.
 */
export function noteFilenames(titles: string[]): string[] {
  const bases = titles.map((title) => safeName(title, "Untitled"));
  const exact = bases.map((base, i) => base === titles[i].normalize("NFC").trim());
  const order = [...titles.keys()].sort((a, b) => Number(exact[b]) - Number(exact[a]) || a - b);

  const used = new Set<string>();
  const names = new Array<string>(titles.length);
  for (const i of order) {
    let name = bases[i];
    for (let counter = 2; used.has(key(name)); counter += 1) name = `${bases[i]} ${counter}`;
    used.add(key(name));
    names[i] = `${name}.md`;
  }
  return names;
}

/** The zip's own name: the workspace and the (UTC) day, e.g. "Acme team - Doqtri 2026-12-16.zip". */
export function archiveFilename(workspaceName: string, at: Date): string {
  return `${safeName(workspaceName, "Vault")} - Doqtri ${at.toISOString().slice(0, 10)}.zip`;
}

/** Content-Disposition for a download called `filename`: an ASCII stand-in, then the real name (RFC 6266). */
export function attachmentHeader(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%]/g, "_");
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
