import { describe, expect, it } from "vitest";
import { confirmBatch, type PendingMove } from "@/components/vault/github-pending";

/* The owner's one-tap confirm of moves GitHub queued (DOQ-76). */

const move = (id: string, nodeId: string, targetStatus: "Built" | "Verified"): PendingMove => ({
  id,
  nodeId,
  targetStatus,
  artifactRef: `https://github.com/acme/rocket/pull/${id}`,
  evidence: {},
  createdAt: "t",
});

describe("confirmBatch", () => {
  it("writes each node once, at the highest status queued for it", () => {
    expect(confirmBatch([move("1", "h2", "Built"), move("2", "h2", "Verified"), move("3", "h3", "Built")])).toEqual([
      { nodeId: "h2", status: "Verified", tool: "github", artifactRef: "https://github.com/acme/rocket/pull/2" },
      { nodeId: "h3", status: "Built", tool: "github", artifactRef: "https://github.com/acme/rocket/pull/3" },
    ]);
  });

  it("is signed as the owner's own github sync, never as the bot", () => {
    expect(confirmBatch([move("1", "h2", "Verified")]).every((w) => w.tool === "github")).toBe(true);
  });
});
