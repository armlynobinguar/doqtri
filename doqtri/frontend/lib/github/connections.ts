import { connectionSecret } from "@/lib/github/webhook-signature";
import { SITE_URL } from "@/lib/site-url";

/*
 * Connecting a GitHub repository to a workspace for auto-verify (WP-4.8,
 * DOQ-76). Pure helpers for /api/github/connections and the settings page.
 */

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GITHUB_URL = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;

/** owner/name from "owner/name" or a github.com URL, lower-cased; null otherwise. */
export function parseRepo(input: unknown): string | null {
  const value = typeof input === "string" ? input.trim() : "";
  const fromUrl = GITHUB_URL.exec(value)?.[1];
  const repo = fromUrl ?? value;
  if (!REPO.test(repo) || repo.includes("..")) return null;
  return repo.toLowerCase();
}

/** The payload URL to give GitHub: the connection's own for a repo webhook. */
export function webhookUrl(connectionId: string, origin: string = SITE_URL): string {
  return `${origin.replace(/\/$/, "")}/api/github/webhook?c=${connectionId}`;
}

/** What the settings page shows an admin to set up a repository webhook. */
export type WebhookSetup = {
  payloadUrl: string;
  /** Null when GITHUB_WEBHOOK_SEED isn't configured on the server. */
  secret: string | null;
  contentType: "application/json";
  events: readonly ["pull_request", "check_suite", "status"];
};

export function webhookSetup(connectionId: string, origin?: string): WebhookSetup {
  return {
    payloadUrl: webhookUrl(connectionId, origin),
    secret: connectionSecret(connectionId),
    contentType: "application/json",
    events: ["pull_request", "check_suite", "status"],
  };
}

/** One row of the recent deliveries log. */
export type DeliveryView = {
  deliveryId: string;
  repo: string | null;
  event: string;
  action: string | null;
  receivedAt: string;
  status: string;
  detail: string | null;
  outcome: { doc: string; node: string; pr: number; status?: string; result: string; tx?: string; reason: string }[];
};
