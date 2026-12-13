import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadVaultDocs } from "@/lib/load-docs";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { WorkspaceGuard } from "@/components/vault/workspace-guard";
import { GlobalGraph } from "@/components/vault/global-graph";

export const metadata = { title: "Graph · Doqtri" };

/**
 * The vault-wide link graph, given the whole pane.
 *
 * This is a static segment, so it wins over the sibling `[docId]` route and
 * `/vault/graph` can never be read as a note id.
 */
export default async function GlobalGraphPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // The active workspace's notes only (WP-1.7): links never reach across.
  const { active: workspace } = await getActiveWorkspace(user.id);
  const docs = await loadVaultDocs(supabase, workspace.id);

  return (
    <>
      <WorkspaceGuard workspaceId={workspace.id} />
      <GlobalGraph docs={docs} />
    </>
  );
}
