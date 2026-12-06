import { describe, expect, it } from "vitest";
import { assertBotWrite, autoTarget, BOT_TOOL, forwardMove, type BotWrite } from "@/lib/github/auto-verify";
import type { GitHubItem } from "@/lib/github/status";

/* Status transitions GitHub may make on its own (DOQ-76). */

const URL = "https://github.com/acme/rocket/pull/12";
const pull = (merged: boolean, ci: "success" | "failure" | "pending" | "none"): GitHubItem => ({
  kind: "pull",
  title: "Ship the API",
  url: URL,
  state: merged ? "closed" : "open",
  merged,
  draft: false,
  headSha: "a".repeat(40),
  mergeCommitSha: merged ? "b".repeat(40) : null,
  ci,
});

describe("autoTarget", () => {
  it("is Verified for a merged PR whose head commit's checks are all green", () => {
    expect(autoTarget(pull(true, "success"))).toMatchObject({
      status: "Verified",
      artifactRef: URL,
      evidence: { pr: 12, merged: true, ci: "success", checksUrl: `${URL}/checks` },
    });
  });

  it("is Built for a merged PR with checks failing, pending or absent", () => {
    for (const ci of ["failure", "pending", "none"] as const) expect(autoTarget(pull(true, ci))?.status).toBe("Built");
  });

  it("is nothing for an open PR, however green, or for an issue", () => {
    expect(autoTarget(pull(false, "success"))).toBeNull();
    expect(autoTarget({ kind: "issue", title: "t", url: "https://github.com/acme/rocket/issues/3", state: "closed", stateReason: "completed" })).toBeNull();
  });

  it("is nothing for a URL that isn't a GitHub pull request", () => {
    expect(autoTarget({ ...pull(true, "success"), url: "https://evil.example/acme/rocket/pull/12" } as GitHubItem)).toBeNull();
  });
});

describe("forwardMove: never downgrade", () => {
  const verified = autoTarget(pull(true, "success"));
  const built = autoTarget(pull(true, "failure"));

  it("moves Planned, Building or no status forward", () => {
    for (const current of [null, undefined, "Planned", "Building"]) expect(forwardMove(current, built)?.status).toBe("Built");
    expect(forwardMove("Built", verified)?.status).toBe("Verified");
  });

  it("never moves a Verified node back to Built, and never rewrites the same status", () => {
    expect(forwardMove("Verified", built)).toBeNull();
    expect(forwardMove("Verified", verified)).toBeNull();
    expect(forwardMove("Built", built)).toBeNull();
  });

  it("does nothing without a target", () => {
    expect(forwardMove("Planned", null)).toBeNull();
  });
});

describe("assertBotWrite: the bot's narrow gate", () => {
  const ok: BotWrite = { fn: "set_node_status_as", docId: "doc", nodeId: "h2", status: "Verified", tool: BOT_TOOL, artifactRef: URL };

  it("allows a forward Built or Verified via set_node_status_as", () => {
    expect(() => assertBotWrite(ok, "Built")).not.toThrow();
    expect(() => assertBotWrite({ ...ok, status: "Built" }, null)).not.toThrow();
  });

  it("refuses every other registry function, a hash change above all", () => {
    for (const fn of ["update_document_as", "anchor_as", "anchor", "update_document", "set_node_status", "add_editor"]) {
      expect(() => assertBotWrite({ ...ok, fn }, null)).toThrow(/only calls set_node_status_as/);
    }
  });

  it("refuses Planned and Building, a downgrade, and a repeat", () => {
    expect(() => assertBotWrite({ ...ok, status: "Planned" }, null)).toThrow(/only sets Built or Verified/);
    expect(() => assertBotWrite({ ...ok, status: "Building" }, null)).toThrow(/only sets Built or Verified/);
    expect(() => assertBotWrite({ ...ok, status: "Built" }, "Verified")).toThrow(/never moves h2 from Verified to Built/);
    expect(() => assertBotWrite(ok, "Verified")).toThrow(/never moves/);
  });

  it("refuses another tool name or an artifact that isn't the PR", () => {
    expect(() => assertBotWrite({ ...ok, tool: "manual" }, null)).toThrow(/writes as github-bot/);
    expect(() => assertBotWrite({ ...ok, artifactRef: "https://example.com" }, null)).toThrow(/pull request's URL/);
  });
});
