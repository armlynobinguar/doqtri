import { isNoAnswer, NoResponseError, readJson } from "@/lib/no-response";
import { archiveFilename } from "@/lib/vault-export/filename";

/** Past the route's own 60 s limit, with time to download a large zip. */
const EXPORT_TIMEOUT_MS = 120_000;

export type VaultExport = { blob: Blob; filename: string; noteCount: number };

/**
 * Asks the server for a workspace's notes as a zip. Rejects with the
 * server's own reason, or NoResponseError when no whole answer came.
 */
export async function fetchVaultExport(
  workspace: { id: string; name: string },
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<VaultExport> {
  let res: Response;
  try {
    res = await fetchImpl(`/api/workspaces/${encodeURIComponent(workspace.id)}/export`, {
      cache: "no-store",
      signal: AbortSignal.timeout(EXPORT_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new NoResponseError({ cause });
  }

  if (!res.ok) {
    const payload = (await readJson(res)) as { error?: unknown } | null;
    if (isNoAnswer(res.status, payload)) throw new NoResponseError();
    throw new Error(typeof payload?.error === "string" ? payload.error : `Could not export notes (${res.status})`);
  }
  // A lapsed session is redirected to the sign-in page, which is a 200 too.
  if (res.headers.get("Content-Type") !== "application/zip") throw new Error("Sign in again to export your notes.");

  try {
    return {
      blob: await res.blob(),
      filename: archiveFilename(workspace.name, new Date()),
      noteCount: Number(res.headers.get("X-Note-Count")) || 0,
    };
  } catch (cause) {
    // The connection dropped partway: part of a zip is not saved.
    throw new NoResponseError({ cause });
  }
}

/** Hands a file to the browser's downloads. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  // Not at once: some browsers read the URL only after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
