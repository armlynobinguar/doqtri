import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Plans } from "@/hooks/use-plans";
import { handlesOf } from "@/lib/comments/mentions";
import type { PlannedNode } from "@/lib/plans/due";

/* Owners and due dates (WP-1.7), rendered to static markup. */

vi.mock("@/lib/plans/client", () => ({}));
import { PlansPanel } from "@/components/vault/plans-panel";

const BO = "00000000-0000-4000-8000-000000000002";
const people = [{ userId: BO, label: "bo@example.com" }, { userId: "00000000-0000-4000-8000-000000000001", label: "ana@example.com" }];
const plan = (over: Partial<PlannedNode>): PlannedNode => ({
  id: over.nodeId ?? "p", docId: "d", nodeId: "h1", nodeLabel: "Ship", detached: false, ownerId: BO, dueOn: "2026-12-14", nodeSince: null, trail: [], createdAt: "2026-12-01T00:00:00Z", status: null, ...over,
});
const render = (over: Partial<Plans> = {}) =>
  renderToStaticMarkup(
    createElement(PlansPanel, {
      docId: "d", title: "Plan", markdown: "# Build\n\n# Ship", node: "root", onNode: () => {},
      plans: { plans: [], people, me: BO, ledgerRead: true, handles: handlesOf(people), role: "editor", today: "2026-12-17", state: "ready", reload: async () => {}, ...over },
    }),
  );

describe("PlansPanel", () => {
  it("says who, and how late, until the ledger says it shipped", () => {
    const late = render({ plans: [plan({})] });
    expect(late).toContain("3 days late");
    expect(late).toContain("1 late");
    expect(late).toContain(">bo</span>");
    const shipped = render({ plans: [plan({ status: "Verified" })] });
    expect(shipped).toContain("Verified");
    expect(shipped).not.toMatch(/\d (days )?late/);
  });

  it("lets editors set plans and viewers only read them", () => {
    expect(render({ plans: [plan({})] })).toContain("plan-editor");
    const viewer = render({ plans: [plan({})], role: "viewer" });
    expect(viewer).not.toContain("plan-editor");
    expect(viewer).toContain("3 days late");
  });

  it("doesn't call a plan late once its heading is gone", () => {
    const html = render({ plans: [plan({ detached: true })] });
    expect(html).toContain("heading gone");
    expect(html).not.toMatch(/\d (days )?late/);
  });

  it("warns when it can't tell what is finished", () => {
    expect(render({ plans: [plan({})], ledgerRead: false })).toContain("couldn&#x27;t be read");
    expect(render({ plans: [plan({})] })).not.toContain("couldn&#x27;t be read");
  });
});
