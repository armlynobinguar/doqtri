import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchGitHubItem, fetchPullsForCommit } from "@/lib/github/fetch";

/* The GitHub reads the webhook relies on (DOQ-76), with fetch stubbed. */

afterEach(() => {
  vi.unstubAllGlobals();
});

function github(state: { merged: boolean }) {
  return vi.fn(async (url: string) => {
    if (url.includes("/issues/")) return Response.json({ title: "t", html_url: "https://github.com/acme/rocket/pull/7", state: "closed", pull_request: {} });
    if (url.includes("/pulls/")) {
      return Response.json({ title: "t", html_url: "https://github.com/acme/rocket/pull/7", state: "closed", merged: state.merged, merge_commit_sha: null, head: { sha: "a".repeat(40) } });
    }
    if (url.includes("/check-runs")) return Response.json({ check_runs: [{ status: "completed", conclusion: "success" }] });
    return Response.json({ state: "success", total_count: 1 });
  });
}

describe("fetchGitHubItem", () => {
  it("serves the cached copy by default and GitHub's current state when fresh", async () => {
    const state = { merged: false };
    vi.stubGlobal("fetch", github(state));
    const ref = { repo: "acme/rocket", number: 7 };
    const first = await fetchGitHubItem(ref);
    expect(first.ok && first.item.kind === "pull" && first.item.merged).toBe(false);
    state.merged = true;
    const cached = await fetchGitHubItem(ref);
    expect(cached.ok && cached.item.kind === "pull" && cached.item.merged).toBe(false);
    const fresh = await fetchGitHubItem(ref, { fresh: true });
    expect(fresh.ok && fresh.item.kind === "pull" && fresh.item.merged).toBe(true);
  });
});

describe("fetchPullsForCommit", () => {
  it("lists the commit's PR numbers", async () => {
    const fetchMock = vi.fn(async () => Response.json([{ number: 12 }, { number: 13 }]));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchPullsForCommit("acme/rocket", "b".repeat(40))).toEqual([12, 13]);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(`https://api.github.com/repos/acme/rocket/commits/${"b".repeat(40)}/pulls?per_page=20`);
  });

  it("is empty when GitHub can't be read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    expect(await fetchPullsForCommit("acme/rocket", "b".repeat(40))).toEqual([]);
  });
});
