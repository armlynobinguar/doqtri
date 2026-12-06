import type { SupabaseClient } from "@supabase/supabase-js";
import { autoTarget, forwardMove, type AutoTarget } from "@/lib/github/auto-verify";
import { botAccess, submitBotStatus, type BotAccess } from "@/lib/github/bot";
import { fetchGitHubItem, fetchPullsForCommit, type FetchResult } from "@/lib/github/fetch";
import type { EventPlan } from "@/lib/github/webhook-events";
import { DoqtriRegistry } from "@/lib/stellar/contract-client";

/*
 * Turning a verified GitHub delivery into node moves (WP-4.8, DOQ-76).
 *
 * For each pull request the delivery names (or the commit's PRs), and each
 * node of the connected workspace's notes linked to it (node_links):
 *   1. read the PR from GitHub's API, fresh: merged? checks all green?
 *      (lib/github/auto-verify.ts decides Built or Verified);
 *   2. read the node's status from the ledger, and move only forward;
 *   3. if the note's workspace made the bot an on-chain editor, the bot
 *      signs set_node_status_as now ("applied"); otherwise the move is
 *      queued for the owner to confirm with one signature ("queued").
 * A Verified node is never touched again.
 */

/** At most this many PRs per delivery, and linked nodes per PR. */
export const MAX_PRS = 20;
export const MAX_LINKS = 50;

export type Connection = { id: string; workspaceId: string; repo: string };

export type MoveOutcome = {
  doc: string;
  node: string;
  pr: number;
  status?: string;
  result: "applied" | "queued" | "no-change" | "error";
  tx?: string;
  reason: string;
};

export type ProcessorDeps = {
  admin: SupabaseClient;
  fetchItem: (ref: { repo: string; number: number }) => Promise<FetchResult>;
  pullsForCommit: (repo: string, sha: string) => Promise<number[]>;
  /** The node's status on the ledger now; null when it has none. Throws when the ledger can't be read. */
  chainStatus: (docId: string, nodeId: string) => Promise<string | null>;
  access: (docId: string) => Promise<BotAccess>;
  submit: (docId: string, nodeId: string, target: AutoTarget, current: string | null) => Promise<string>;
};

export function defaultDeps(admin: SupabaseClient): ProcessorDeps {
  return {
    admin,
    fetchItem: (ref) => fetchGitHubItem(ref, { fresh: true }),
    pullsForCommit: fetchPullsForCommit,
    chainStatus: async (docId, nodeId) => (await DoqtriRegistry.readNode(docId, nodeId))?.status ?? null,
    access: (docId) => botAccess(docId),
    submit: (docId, nodeId, target, current) => submitBotStatus(docId, nodeId, target, current),
  };
}

type Link = { document_id: string; node_id: string; repo: string; number: number };

/** The connected workspace's nodes linked to these PRs of `repo`. */
async function linkedNodes(admin: SupabaseClient, connection: Connection, prs: number[]): Promise<Link[]> {
  const { data, error } = await admin
    .from("node_links")
    .select("document_id, node_id, repo, number, documents!inner(workspace_id)")
    .eq("provider", "github")
    .eq("documents.workspace_id", connection.workspaceId)
    .in("number", prs)
    .limit(MAX_LINKS * prs.length);
  if (error) throw new Error(`node_links: ${error.message}`);
  // node_links keeps the repo as typed; GitHub's full_name compares case-insensitively.
  return ((data ?? []) as Link[]).filter((l) => l.repo.toLowerCase() === connection.repo);
}

/** Queues a move for the owner's one-tap confirm; a Verified supersedes an open Built. */
async function queue(admin: SupabaseClient, link: Link, target: AutoTarget, deliveryId: string): Promise<void> {
  const open = await admin
    .from("github_pending_anchors")
    .select("id")
    .eq("document_id", link.document_id)
    .eq("node_id", link.node_id)
    .eq("target_status", target.status)
    .is("resolved_at", null)
    .maybeSingle();
  if (open.error) throw new Error(`pending: ${open.error.message}`);
  if (open.data) {
    const { error } = await admin
      .from("github_pending_anchors")
      .update({ artifact_ref: target.artifactRef, evidence: target.evidence, delivery_id: deliveryId })
      .eq("id", open.data.id);
    if (error) throw new Error(`pending: ${error.message}`);
  } else {
    const { error } = await admin.from("github_pending_anchors").insert({
      document_id: link.document_id,
      node_id: link.node_id,
      target_status: target.status,
      artifact_ref: target.artifactRef,
      evidence: target.evidence,
      delivery_id: deliveryId,
    });
    if (error && error.code !== "23505") throw new Error(`pending: ${error.message}`);
  }
  if (target.status === "Verified") {
    await admin
      .from("github_pending_anchors")
      .update({ resolved_at: new Date().toISOString() })
      .eq("document_id", link.document_id)
      .eq("node_id", link.node_id)
      .eq("target_status", "Built")
      .is("resolved_at", null);
  }
}

/** The PRs a re-check covers: the delivery's own, else the commit's. */
async function prsOf(plan: Extract<EventPlan, { kind: "recheck" }>, deps: ProcessorDeps): Promise<number[]> {
  const prs = plan.prs.length ? plan.prs : plan.sha ? await deps.pullsForCommit(plan.repo, plan.sha) : [];
  return [...new Set(prs)].slice(0, MAX_PRS);
}

/** Every node move a re-check makes or queues, for the delivery log. Never throws. */
export async function processRecheck(
  plan: Extract<EventPlan, { kind: "recheck" }>,
  connections: Connection[],
  deliveryId: string,
  deps: ProcessorDeps,
): Promise<MoveOutcome[]> {
  const outcomes: MoveOutcome[] = [];
  const prs = await prsOf(plan, deps);
  if (!prs.length) return outcomes;

  for (const connection of connections) {
    let links: Link[];
    try {
      links = await linkedNodes(deps.admin, connection, prs);
    } catch (e) {
      outcomes.push({ doc: "", node: "", pr: prs[0], result: "error", reason: e instanceof Error ? e.message : "links unreadable" });
      continue;
    }
    for (const pr of prs) {
      const forPr = links.filter((l) => l.number === pr);
      if (!forPr.length) continue;
      const fetched = await deps.fetchItem({ repo: connection.repo, number: pr });
      if (!fetched.ok) {
        for (const l of forPr) outcomes.push({ doc: l.document_id, node: l.node_id, pr, result: "error", reason: fetched.message });
        continue;
      }
      const target = autoTarget(fetched.item);
      for (const link of forPr) {
        const base = { doc: link.document_id, node: link.node_id, pr };
        if (!target) {
          outcomes.push({ ...base, result: "no-change", reason: "not merged" });
          continue;
        }
        try {
          const current = await deps.chainStatus(link.document_id, link.node_id);
          const move = forwardMove(current, target);
          if (!move) {
            outcomes.push({ ...base, status: current ?? undefined, result: "no-change", reason: `already ${current} on-chain` });
            continue;
          }
          const access = await deps.access(link.document_id);
          if (access.ok) {
            const tx = await deps.submit(link.document_id, link.node_id, move, current);
            outcomes.push({ ...base, status: move.status, result: "applied", tx, reason: `${current ?? "no status"} → ${move.status}, signed by the GitHub bot` });
          } else {
            await queue(deps.admin, link, move, deliveryId);
            outcomes.push({ ...base, status: move.status, result: "queued", reason: `${current ?? "no status"} → ${move.status}, waiting for the owner (${access.reason})` });
          }
        } catch (e) {
          outcomes.push({ ...base, status: target.status, result: "error", reason: e instanceof Error ? e.message.slice(0, 200) : "failed" });
        }
      }
    }
  }
  return outcomes;
}

/** The delivery's status in the log, from its outcomes. */
export function deliveryStatus(outcomes: MoveOutcome[]): "applied" | "queued" | "no-change" | "error" {
  if (outcomes.some((o) => o.result === "error")) return "error";
  if (outcomes.some((o) => o.result === "applied")) return "applied";
  if (outcomes.some((o) => o.result === "queued")) return "queued";
  return "no-change";
}
