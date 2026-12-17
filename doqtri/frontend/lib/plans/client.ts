import type { Person } from "@/lib/comments/mentions";
import type { PlannedNode } from "@/lib/plans/due";
import { nodesToRead, planStatus, type NodePlan, type TrailStep } from "@/lib/plans/progress";
import { nodeKey, readNodes } from "@/lib/stellar/node-status";
import { NETWORK } from "@/lib/stellar/smart-wallet-config";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { supabaseWriteError, WRITE_TIMEOUT_MS } from "@/lib/write-outcome";

/**
 * Reading and setting owners and due dates from the browser (WP-1.7): rows
 * through RLS, statuses from the ledger, writes through set_node_plan().
 */

const COLUMNS = "id, document_id, node_id, node_label, detached, owner_id, due_on, node_since, trail, created_at";

/** Plans a workspace's view reads at most; the database caps a page at this too. */
const MAX_PLANS = 1000;

type Row = {
  id: string;
  document_id: string;
  node_id: string;
  node_label: string;
  detached: boolean;
  owner_id: string | null;
  due_on: string | null;
  node_since: string | null;
  trail: TrailStep[];
  created_at: string;
};

const planOf = (r: Row): NodePlan => ({
  id: r.id,
  docId: r.document_id,
  nodeId: r.node_id,
  nodeLabel: r.node_label,
  detached: r.detached,
  ownerId: r.owner_id,
  dueOn: r.due_on,
  nodeSince: r.node_since,
  trail: r.trail,
  createdAt: r.created_at,
});

export type LoadedPlans<T extends PlannedNode = PlannedNode> = {
  plans: T[];
  people: Person[];
  /** The signed-in user. */
  me: string | null;
  /** False when the ledger didn't answer: then no plan here has a status. */
  ledgerRead: boolean;
};

async function withPeople(workspaceId: string): Promise<Pick<LoadedPlans, "people" | "me">> {
  const supabase = createSupabaseBrowserClient();
  const [roster, session] = await Promise.all([
    supabase.rpc("workspace_roster", { p_workspace_id: workspaceId, p_network: NETWORK }),
    supabase.auth.getSession(),
  ]);
  if (roster.error) throw new Error(roster.error.message);
  return {
    people: ((roster.data ?? []) as { user_id: string; label: string | null }[]).map((r) => ({ userId: r.user_id, label: r.label })),
    me: session.data.session?.user.id ?? null,
  };
}

async function withStatus<T extends NodePlan>(plans: T[]): Promise<{ plans: (T & PlannedNode)[]; ledgerRead: boolean }> {
  try {
    const nodes = await readNodes(plans.flatMap(nodesToRead));
    return { plans: plans.map((p) => ({ ...p, status: planStatus(p, (nodeId) => nodes.get(nodeKey({ docId: p.docId, nodeId }))) })), ledgerRead: true };
  } catch {
    return { plans: plans.map((p) => ({ ...p, status: null })), ledgerRead: false };
  }
}

/** Rows left with neither an owner nor a date (their owner's account was deleted) have nothing to show. */
const isPlanned = (r: Row) => r.owner_id !== null || r.due_on !== null;

/** One note's plans. */
export async function loadNotePlans(docId: string, workspaceId: string): Promise<LoadedPlans> {
  const [rows, people] = await Promise.all([createSupabaseBrowserClient().from("node_plans").select(COLUMNS).eq("document_id", docId), withPeople(workspaceId)]);
  if (rows.error) throw new Error(rows.error.message);
  return { ...people, ...(await withStatus(((rows.data ?? []) as Row[]).filter(isPlanned).map(planOf))) };
}

export type WorkspacePlan = PlannedNode & { docTitle: string };

/** Every plan in a workspace's notes. */
export async function loadWorkspacePlans(workspaceId: string): Promise<LoadedPlans<WorkspacePlan>> {
  const [rows, people] = await Promise.all([
    createSupabaseBrowserClient()
      .from("node_plans")
      .select(`${COLUMNS}, documents!inner(title)`)
      .eq("documents.workspace_id", workspaceId)
      .order("due_on", { ascending: true, nullsFirst: false })
      .limit(MAX_PLANS),
    withPeople(workspaceId),
  ]);
  if (rows.error) throw new Error(rows.error.message);
  const plans = ((rows.data ?? []) as unknown as (Row & { documents: { title: string } })[])
    .filter(isPlanned)
    .map((r) => ({ ...planOf(r), docTitle: r.documents.title }));
  return { ...people, ...(await withStatus(plans)) };
}

/** Sets a node's owner and due date; with neither, it has no plan any more. */
export async function setNodePlan(docId: string, node: { id: string; label: string }, plan: { ownerId: string | null; dueOn: string | null }): Promise<void> {
  const { error, status } = await createSupabaseBrowserClient()
    .rpc("set_node_plan", { p_document_id: docId, p_node_id: node.id, p_node_label: node.label.slice(0, 1000), p_owner_id: plan.ownerId, p_due_on: plan.dueOn })
    .abortSignal(AbortSignal.timeout(WRITE_TIMEOUT_MS));
  if (error) throw supabaseWriteError(error, status);
}
