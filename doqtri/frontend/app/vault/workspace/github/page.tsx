import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { GithubSettingsView } from "@/components/vault/github-settings-view";
import { getActiveWorkspace } from "@/lib/active-workspace";
import { autoAnchorState } from "@/lib/github/auto-anchor-state";
import { botAddress } from "@/lib/github/bot-address";
import { REGISTRY_EDITORS } from "@/lib/stellar/config";
import { DoqtriRegistry } from "@/lib/stellar/contract-client";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { roleAtLeast } from "@/lib/workspace-roles";

export const metadata: Metadata = { title: "GitHub · Doqtri", robots: { index: false } };

/**
 * Settings → GitHub for a workspace (WP-4.8, DOQ-76): connected repos,
 * their webhook setup, auto-anchor on or off, and recent deliveries.
 * `?ws=` picks the workspace, else the vault's active one. Whether the bot
 * is an editor is read from the ledger here.
 */
export default async function GithubSettingsPage(props: PageProps<"/vault/workspace/github">) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ active, workspaces }, searchParams] = await Promise.all([getActiveWorkspace(user.id), props.searchParams]);
  const requested = typeof searchParams.ws === "string" ? searchParams.ws : null;
  const workspace = workspaces.find((w) => w.id === requested) ?? active;

  const bot = botAddress();
  let botIsEditor: boolean | null = false;
  if (bot && REGISTRY_EDITORS && !workspace.personal) {
    botIsEditor = await DoqtriRegistry.readIsEditor(workspace.id, bot).catch(() => null);
  }
  const state = autoAnchorState({ bot, registryEditors: REGISTRY_EDITORS, personal: workspace.personal, botIsEditor });

  return (
    <GithubSettingsView
      key={workspace.id}
      workspaceId={workspace.id}
      workspaceName={workspace.name}
      state={state}
      canManage={roleAtLeast(workspace.role, "admin")}
    />
  );
}
