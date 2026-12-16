import { listMyWorkspaces } from "@/lib/active-workspace";
import { logError } from "@/lib/log-error";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { buildVaultArchive } from "@/lib/vault-export/archive";
import { archiveFilename, attachmentHeader } from "@/lib/vault-export/filename";
import { loadExportNotes } from "@/lib/vault-export/load";

export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "private, no-store" };
const CHUNK = 64 * 1024;

/**
 * Every note of a workspace as a zip of markdown files (WP-1.7).
 *
 * Open to every member, viewers included: they can already read all of it.
 * Runs with the caller's own client throughout, so RLS decides what goes in,
 * and a workspace they are not in is answered as not found. The zip is built
 * before the answer starts, so a failure is an error and never half a file.
 */
export async function GET(_request: Request, context: RouteContext<"/api/workspaces/[id]/export">) {
  const { id } = await context.params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return refuse("Not signed in", 401);

  try {
    const workspace = (await listMyWorkspaces(supabase, user.id)).find((w) => w.id === id);
    if (!workspace) return refuse("That workspace isn't one of yours.", 404);

    const notes = await loadExportNotes(supabase, workspace.id);
    if (notes.length === 0) return refuse("There are no notes to export yet.", 409);

    const exportedAt = new Date();
    const zip = await buildVaultArchive({ workspace, notes, exportedAt });
    return new Response(inChunks(zip), {
      headers: {
        ...NO_STORE,
        "Content-Type": "application/zip",
        "Content-Disposition": attachmentHeader(archiveFilename(workspace.name, exportedAt)),
        "X-Content-Type-Options": "nosniff",
        "X-Note-Count": String(notes.length),
      },
    });
  } catch (error) {
    logError("[workspaces/export] failed", error);
    return refuse("Your notes couldn't be exported right now. Try again.", 500);
  }
}

function refuse(error: string, status: number) {
  return Response.json({ error }, { status, headers: NO_STORE });
}

/** Streamed, because Vercel refuses a buffered answer over 4.5 MB. */
function inChunks(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + CHUNK));
      offset += CHUNK;
    },
  });
}
