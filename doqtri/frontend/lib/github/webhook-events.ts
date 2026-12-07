/*
 * Which GitHub webhook deliveries matter, and what to re-check (WP-4.8,
 * DOQ-76). Pure: the route verifies the signature first, then asks this.
 *
 * Doqtri never trusts a delivery's payload for the decision itself. A
 * delivery only says *which* pull requests to look at again; the status is
 * then read from GitHub's API (merged? every check on the head commit
 * green?), so a forged or stale payload can't move a node by itself.
 *
 *   ping                        answered, nothing else
 *   pull_request  closed+merged re-check that PR (merged → Built, maybe Verified)
 *   check_suite   completed     re-check the suite's PRs and its head commit
 *   status        success       re-check the commit's PRs
 * Every other event name is refused (unknown); other actions of these are
 * ignored. Subscribe the hook to exactly these four.
 */

export const ACCEPTED_EVENTS = ["ping", "pull_request", "check_suite", "status"] as const;
export type AcceptedEvent = (typeof ACCEPTED_EVENTS)[number];

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA = /^[0-9a-f]{40}$/;
const DELIVERY = /^[A-Za-z0-9-]{8,64}$/;

export type EventPlan =
  | { kind: "ping"; repo: string | null }
  | { kind: "recheck"; repo: string; prs: number[]; sha: string | null; reason: string }
  | { kind: "ignore"; repo: string | null; reason: string };

export function isAcceptedEvent(event: string | null): event is AcceptedEvent {
  return (ACCEPTED_EVENTS as readonly string[]).includes(event ?? "");
}

export function isDeliveryId(id: string | null): id is string {
  return id != null && DELIVERY.test(id);
}

type Payload = Record<string, unknown>;

const obj = (v: unknown): Payload | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Payload) : null);

/** repository.full_name, lower-cased; null when missing or malformed. */
export function repoOf(payload: unknown): string | null {
  const name = obj(obj(payload)?.repository)?.full_name;
  return typeof name === "string" && REPO.test(name) ? name.toLowerCase() : null;
}

const prNumber = (v: unknown): number | null => {
  const n = obj(v)?.number;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
};

const sha = (v: unknown): string | null => (typeof v === "string" && SHA.test(v) ? v : null);

/** What a verified delivery asks Doqtri to do. */
export function planEvent(event: AcceptedEvent, payload: unknown): EventPlan {
  const p = obj(payload) ?? {};
  const repo = repoOf(p);
  if (event === "ping") return { kind: "ping", repo };
  if (!repo) return { kind: "ignore", repo: null, reason: "no repository in the payload" };

  if (event === "pull_request") {
    const pr = obj(p.pull_request);
    const number = prNumber(pr) ?? prNumber(p);
    if (p.action !== "closed" || pr?.merged !== true || number == null) {
      return { kind: "ignore", repo, reason: `pull_request ${String(p.action ?? "?")}: only a merge moves a node` };
    }
    return { kind: "recheck", repo, prs: [number], sha: sha(obj(pr.head)?.sha), reason: `PR #${number} merged` };
  }

  if (event === "check_suite") {
    const suite = obj(p.check_suite);
    if (p.action !== "completed" || !suite) return { kind: "ignore", repo, reason: `check_suite ${String(p.action ?? "?")}` };
    const prs = (Array.isArray(suite.pull_requests) ? suite.pull_requests : []).map(prNumber).filter((n): n is number => n != null);
    const head = sha(suite.head_sha);
    if (!prs.length && !head) return { kind: "ignore", repo, reason: "check_suite without a commit or PR" };
    return { kind: "recheck", repo, prs, sha: head, reason: `check suite ${String(suite.conclusion ?? "completed")} on ${head?.slice(0, 7) ?? "?"}` };
  }

  // status
  const head = sha(p.sha);
  if (p.state !== "success" || !head) return { kind: "ignore", repo, reason: `status ${String(p.state ?? "?")}: only success can verify` };
  return { kind: "recheck", repo, prs: [], sha: head, reason: `status success on ${head.slice(0, 7)}` };
}
