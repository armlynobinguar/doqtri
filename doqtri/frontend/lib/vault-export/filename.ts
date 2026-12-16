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
