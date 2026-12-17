import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DueView } from "@/components/vault/due-view";
import { WorkspaceGuard } from "@/components/vault/workspace-guard";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Due · Doqtri", robots: { index: false } };

/** What is due across the active workspace (WP-1.7). A static segment, so it wins over `[docId]`. */
export default async function DuePage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { active } = await getActiveWorkspace(user.id);
  return (
    <>
      <WorkspaceGuard workspaceId={active.id} />
      <DueView />
    </>
  );
}
