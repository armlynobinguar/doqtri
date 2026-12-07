import { describe, expect, it } from "vitest";
import { isAcceptedEvent, isDeliveryId, planEvent, repoOf } from "@/lib/github/webhook-events";

/* Mapping GitHub deliveries to what Doqtri re-checks (DOQ-76). */

const repository = { full_name: "Acme/Rocket" };
const SHA = "a".repeat(40);

describe("isAcceptedEvent and isDeliveryId", () => {
  it("accepts exactly ping, pull_request, check_suite and status", () => {
    for (const e of ["ping", "pull_request", "check_suite", "status"]) expect(isAcceptedEvent(e)).toBe(true);
    for (const e of ["push", "check_run", "issues", "", null, "PULL_REQUEST"]) expect(isAcceptedEvent(e)).toBe(false);
  });

  it("takes GitHub's GUID delivery ids and nothing odd", () => {
    expect(isDeliveryId("72d3162e-cc78-11e3-81ab-4c9367dc0958")).toBe(true);
    for (const id of [null, "", "short", "a b c d e f g h", "x".repeat(65), "72d3162e;drop"]) expect(isDeliveryId(id)).toBe(false);
  });
});

describe("repoOf", () => {
  it("lower-cases owner/name and refuses anything else", () => {
    expect(repoOf({ repository })).toBe("acme/rocket");
    expect(repoOf({ repository: { full_name: "acme/rocket/x" } })).toBeNull();
    expect(repoOf({ repository: { full_name: 3 } })).toBeNull();
    expect(repoOf(null)).toBeNull();
  });
});

describe("planEvent", () => {
  it("re-checks a merged pull request", () => {
    const plan = planEvent("pull_request", {
      action: "closed",
      number: 12,
      pull_request: { number: 12, merged: true, head: { sha: SHA } },
      repository,
    });
    expect(plan).toEqual({ kind: "recheck", repo: "acme/rocket", prs: [12], sha: SHA, reason: "PR #12 merged" });
  });

  it("ignores a PR closed without merging, opened, or synchronized", () => {
    expect(planEvent("pull_request", { action: "closed", pull_request: { number: 12, merged: false }, repository }).kind).toBe("ignore");
    expect(planEvent("pull_request", { action: "opened", pull_request: { number: 12, merged: false }, repository }).kind).toBe("ignore");
    expect(planEvent("pull_request", { action: "synchronize", pull_request: { number: 12 }, repository }).kind).toBe("ignore");
  });

  it("re-checks a completed check suite's PRs and head commit, whatever its conclusion", () => {
    const plan = planEvent("check_suite", {
      action: "completed",
      check_suite: { head_sha: SHA, conclusion: "success", pull_requests: [{ number: 12 }, { number: "x" }, { number: 13 }] },
      repository,
    });
    expect(plan).toMatchObject({ kind: "recheck", prs: [12, 13], sha: SHA });
    // A failed suite is re-checked too: GitHub's API decides, and it never downgrades.
    expect(planEvent("check_suite", { action: "completed", check_suite: { head_sha: SHA, conclusion: "failure" }, repository }).kind).toBe(
      "recheck",
    );
    expect(planEvent("check_suite", { action: "requested", check_suite: { head_sha: SHA }, repository }).kind).toBe("ignore");
  });

  it("re-checks a commit on a successful status only", () => {
    expect(planEvent("status", { state: "success", sha: SHA, repository })).toMatchObject({ kind: "recheck", prs: [], sha: SHA });
    for (const state of ["pending", "failure", "error"]) expect(planEvent("status", { state, sha: SHA, repository }).kind).toBe("ignore");
    expect(planEvent("status", { state: "success", sha: "nothex", repository }).kind).toBe("ignore");
  });

  it("answers a ping, and ignores anything without a repository", () => {
    expect(planEvent("ping", { zen: "Keep it logically awesome.", repository })).toEqual({ kind: "ping", repo: "acme/rocket" });
    expect(planEvent("pull_request", { action: "closed", pull_request: { merged: true, number: 1 } }).kind).toBe("ignore");
    expect(planEvent("status", "not an object").kind).toBe("ignore");
  });
});
