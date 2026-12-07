import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { GitHubItem } from "@/lib/github/status";
import { deliveryStatus, processRecheck, type Connection, type ProcessorDeps } from "@/lib/github/webhook-processor";

/*
 * A verified delivery's node moves (DOQ-76) with GitHub, the ledger, the
 * bot and Supabase faked: the transitions, never a downgrade, the bot when
 * the workspace opted in and the pending queue when not.
 */

const DOC = "6ab2f80f-6d44-4456-89e9-8ca08aecf6ec";
const CONN: Connection = { id: "c1", workspaceId: "w1", repo: "acme/rocket" };
const URL = "https://github.com/acme/rocket/pull/12";
const plan = { kind: "recheck" as const, repo: "acme/rocket", prs: [12], sha: null, reason: "PR #12 merged" };

type Row = Record<string, unknown>;

function fakeAdmin(links: Row[]) {
  const pending: Row[] = [];
  const linkQueries: Record<string, unknown>[] = [];
  const admin = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let mode: "select" | "update" = "select";
      let changes: Row = {};
      const matches = (r: Row) => Object.entries(filters).every(([k, v]) => (v === null ? r[k] == null : r[k] === v));
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => {
          filters[k] = v;
          if (mode === "update" && table === "github_pending_anchors" && Object.keys(filters).length >= 1 && "id" in filters) {
            pending.filter(matches).forEach((r) => Object.assign(r, changes));
            return Promise.resolve({ error: null });
          }
          return q;
        },
        in: (k: string, v: unknown) => {
          filters[k] = v;
          return q;
        },
        is: (k: string, v: unknown) => {
          filters[k] = v;
          if (mode === "update") {
            pending.filter(matches).forEach((r) => Object.assign(r, changes));
            return Promise.resolve({ error: null });
          }
          return q;
        },
        limit: async () => {
          linkQueries.push({ ...filters });
          return { data: links, error: null };
        },
        maybeSingle: async () => ({ data: pending.find(matches) ?? null, error: null }),
        insert: async (row: Row) => {
          pending.push({ id: `p${pending.length + 1}`, resolved_at: null, ...row });
          return { error: null };
        },
        update: (c: Row) => {
          mode = "update";
          changes = c;
          return q;
        },
      };
      return q;
    },
  };
  return { admin: admin as unknown as SupabaseClient, pending, linkQueries };
}

const pull = (merged: boolean, ci: "success" | "failure" | "pending"): GitHubItem => ({
  kind: "pull",
  title: "API",
  url: URL,
  state: merged ? "closed" : "open",
  merged,
  draft: false,
  headSha: "a".repeat(40),
  mergeCommitSha: merged ? "b".repeat(40) : null,
  ci,
});

function deps(over: Partial<ProcessorDeps> & { links?: Row[] } = {}) {
  const fake = fakeAdmin(over.links ?? [{ document_id: DOC, node_id: "h2", repo: "Acme/Rocket", number: 12 }]);
  const submit = vi.fn(async () => "e".repeat(64));
  const d: ProcessorDeps = {
    admin: fake.admin,
    fetchItem: async () => ({ ok: true, item: pull(true, "success") }),
    pullsForCommit: async () => [],
    chainStatus: async () => "Building",
    access: async () => ({ ok: true, workspaceId: "w1" }),
    submit,
    ...over,
  };
  return { d, fake, submit };
}

describe("processRecheck: the bot signs when the workspace opted in", () => {
  it("moves a merged, green PR's node to Verified with the bot", async () => {
    const { d, submit } = deps();
    const out = await processRecheck(plan, [CONN], "del-1", d);
    expect(out).toEqual([
      { doc: DOC, node: "h2", pr: 12, status: "Verified", result: "applied", tx: "e".repeat(64), reason: "Building → Verified, signed by the GitHub bot" },
    ]);
    expect(submit).toHaveBeenCalledWith(DOC, "h2", expect.objectContaining({ status: "Verified", artifactRef: URL }), "Building");
    expect(deliveryStatus(out)).toBe("applied");
  });

  it("moves a merged PR with checks not all green only to Built", async () => {
    const { d, submit } = deps({ fetchItem: async () => ({ ok: true, item: pull(true, "pending") }) });
    expect((await processRecheck(plan, [CONN], "del-1", d))[0]).toMatchObject({ status: "Built", result: "applied" });
    expect(submit).toHaveBeenCalledWith(DOC, "h2", expect.objectContaining({ status: "Built" }), "Building");
  });

  it("then Built → Verified when the checks go green", async () => {
    const { d } = deps({ chainStatus: async () => "Built" });
    expect((await processRecheck(plan, [CONN], "del-2", d))[0]).toMatchObject({ status: "Verified", result: "applied" });
  });
});

describe("processRecheck: never downgrade, never repeat", () => {
  it("leaves a Verified node alone, even when checks later fail", async () => {
    const { d, submit } = deps({ chainStatus: async () => "Verified", fetchItem: async () => ({ ok: true, item: pull(true, "failure") }) });
    expect((await processRecheck(plan, [CONN], "del-3", d))[0]).toMatchObject({ result: "no-change", reason: "already Verified on-chain" });
    expect(submit).not.toHaveBeenCalled();
  });

  it("does not rewrite a status the node already has", async () => {
    const { d, submit } = deps({ chainStatus: async () => "Built", fetchItem: async () => ({ ok: true, item: pull(true, "failure") }) });
    expect((await processRecheck(plan, [CONN], "del-3", d))[0].result).toBe("no-change");
    expect(submit).not.toHaveBeenCalled();
  });

  it("does nothing for a PR that isn't merged", async () => {
    const { d, submit } = deps({ fetchItem: async () => ({ ok: true, item: pull(false, "success") }) });
    expect((await processRecheck(plan, [CONN], "del-3", d))[0]).toMatchObject({ result: "no-change", reason: "not merged" });
    expect(submit).not.toHaveBeenCalled();
  });
});

describe("processRecheck: the pending queue when the bot can't sign", () => {
  it("queues the move for the owner, with the PR as evidence", async () => {
    const { d, fake, submit } = deps({ access: async () => ({ ok: false, reason: "not-editor" }) });
    const out = await processRecheck(plan, [CONN], "del-4", d);
    expect(out[0]).toMatchObject({ result: "queued", status: "Verified" });
    expect(submit).not.toHaveBeenCalled();
    expect(fake.pending).toEqual([
      expect.objectContaining({ document_id: DOC, node_id: "h2", target_status: "Verified", artifact_ref: URL, delivery_id: "del-4" }),
    ]);
    expect(deliveryStatus(out)).toBe("queued");
  });

  it("refreshes an open move instead of queueing it twice", async () => {
    const { d, fake } = deps({ access: async () => ({ ok: false, reason: "no-workspace" }) });
    await processRecheck(plan, [CONN], "del-5", d);
    await processRecheck(plan, [CONN], "del-6", d);
    expect(fake.pending).toHaveLength(1);
    expect(fake.pending[0].delivery_id).toBe("del-6");
  });

  it("closes an open Built when Verified is queued for the same node", async () => {
    const { d, fake } = deps({ access: async () => ({ ok: false, reason: "not-editor" }), fetchItem: async () => ({ ok: true, item: pull(true, "pending") }) });
    await processRecheck(plan, [CONN], "del-7", d);
    d.fetchItem = async () => ({ ok: true, item: pull(true, "success") });
    await processRecheck(plan, [CONN], "del-8", d);
    const open = fake.pending.filter((p) => p.resolved_at == null);
    expect(open.map((p) => p.target_status)).toEqual(["Verified"]);
  });
});

describe("processRecheck: scope and errors", () => {
  it("reads only the connected workspace's links, and matches the repo case-insensitively", async () => {
    const { d, fake } = deps({
      links: [
        { document_id: DOC, node_id: "h2", repo: "acme/rocket", number: 12 },
        { document_id: DOC, node_id: "h3", repo: "acme/other", number: 12 },
      ],
    });
    const out = await processRecheck(plan, [CONN], "del-9", d);
    expect(out.map((o) => o.node)).toEqual(["h2"]);
    expect(fake.linkQueries[0]).toMatchObject({ provider: "github", "documents.workspace_id": "w1", number: [12] });
  });

  it("finds a commit's PRs for a status delivery", async () => {
    const pullsForCommit = vi.fn(async () => [12]);
    const { d } = deps({ pullsForCommit });
    const out = await processRecheck({ ...plan, prs: [], sha: "c".repeat(40) }, [CONN], "del-10", d);
    expect(pullsForCommit).toHaveBeenCalledWith("acme/rocket", "c".repeat(40));
    expect(out[0].result).toBe("applied");
  });

  it("records an unreadable PR or ledger as an error and moves nothing", async () => {
    const { d, submit } = deps({ fetchItem: async () => ({ ok: false, error: "rate_limited", message: "GitHub rate limit reached." }) });
    expect((await processRecheck(plan, [CONN], "del-11", d))[0]).toMatchObject({ result: "error", reason: "GitHub rate limit reached." });
    const ledgerDown = deps({ chainStatus: async () => Promise.reject(new Error("rpc down")) });
    const out = await processRecheck(plan, [CONN], "del-12", ledgerDown.d);
    expect(out[0]).toMatchObject({ result: "error", reason: "rpc down" });
    expect(deliveryStatus(out)).toBe("error");
    expect(submit).not.toHaveBeenCalled();
  });

  it("does nothing for a PR no node links to", async () => {
    const { d, submit } = deps({ links: [] });
    expect(await processRecheck(plan, [CONN], "del-13", d)).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
  });
});
