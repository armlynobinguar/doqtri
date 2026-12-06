import { loadPublicHeadings } from "@/lib/audit/public-headings";
import { DoqtriRegistry, type ChainDocument } from "@/lib/stellar/contract-client";
import { IS_MAINNET } from "@/lib/stellar/config";
import { getDocumentHistory, type DocumentHistory } from "@/lib/stellar/history";
import { loadSignedBy } from "@/lib/signoff/progress";
import { botAddress } from "@/lib/github/bot-address";
import { botLabel } from "@/lib/github/bot-label";

/*
 * One document's public state in a few numbers (WP-4.8, DOQ-72): what the
 * badge, the embeddable card and oEmbed show. It is read from the same
 * places as the audit page at /d/[docId] and shows no more than it does:
 * the version, hash and time from the registry's get_document, node
 * statuses rebuilt from the ledger's history, and the note's title only
 * when its headings are public (lib/audit/public-headings.ts).
 */

/** Doc ids the contract may hold: app UUIDs and the early demo slugs. */
export const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type NodeCounts = {
  /** Nodes with a status on the ledger; headings never written are not counted. */
  total: number;
  planned: number;
  building: number;
  built: number;
  verified: number;
};

export type AnchoredSummary = {
  state: "anchored";
  docId: string;
  network: "testnet" | "mainnet";
  version: number;
  contentHash: string;
  /** When the current version was anchored, unix seconds (get_document's updated_at). */
  updatedAt: number;
  /** The transaction that anchored the current version, when history found it. */
  txHash: string | null;
  /** The note's title, only when its headings are public; never otherwise. */
  title: string | null;
  /** Null when the history (and so the statuses) could not be read. */
  nodes: NodeCounts | null;
  /**
   * How many reviewers signed off on the current version on DoqtriSignoff
   * (DOQ-75), read from the chain; null when the contract isn't configured
   * or couldn't be read.
   */
  signedOffBy: number | null;
  /**
   * Nodes whose latest status the Doqtri GitHub bot signed (DOQ-76): the
   * ledger's signer is the bot and its tool github-bot. 0 when none, or
   * when no bot is configured.
   */
  autoVerified: number;
};

export type AuditSummary =
  | { state: "invalid" | "not-anchored" | "unreachable"; docId: string }
  | AnchoredSummary;

export const NETWORK: AnchoredSummary["network"] = IS_MAINNET ? "mainnet" : "testnet";

/** Each node's latest status on the ledger, counted by status. */
export function countNodes(history: Pick<DocumentHistory, "nodes">): NodeCounts {
  const counts: NodeCounts = { total: 0, planned: 0, building: 0, built: 0, verified: 0 };
  for (const node of history.nodes) {
    counts.total += 1;
    switch (node.status) {
      case "Verified":
        counts.verified += 1;
        break;
      case "Built":
        counts.built += 1;
        break;
      case "Building":
        counts.building += 1;
        break;
      default:
        counts.planned += 1;
    }
  }
  return counts;
}

/**
 * The summary of an anchored document. Pure: the registry read, the history
 * and the public labels are passed in. Like the audit page, an incomplete
 * history (some versions not found) names no transaction, since its version
 * numbers can be wrong.
 */
export function summarize(
  docId: string,
  doc: ChainDocument,
  history: DocumentHistory | null,
  labels: Map<string, string> | null,
  network: AnchoredSummary["network"] = NETWORK,
  signedOffBy: number | null = null,
  bot: string | null = null,
): AnchoredSummary {
  const current = history && !history.incomplete ? history.versions.find((v) => v.version === doc.version) : undefined;
  const title = labels?.get("root")?.trim() || null;
  return {
    state: "anchored",
    docId,
    network,
    version: doc.version,
    contentHash: doc.contentHash,
    updatedAt: doc.updatedAt,
    txHash: current?.txHash ?? null,
    title,
    nodes: history ? countNodes(history) : null,
    signedOffBy,
    autoVerified: history ? history.nodes.filter((node) => botLabel(node, bot) !== null).length : 0,
  };
}

/**
 * Reads a document's summary. Never throws: a bad id, a document the ledger
 * does not hold, and a ledger that could not be read are states of their own.
 * History and labels are enrichments, as on the audit page.
 */
export async function loadAuditSummary(docId: string): Promise<AuditSummary> {
  if (!DOC_ID.test(docId)) return { state: "invalid", docId };
  let doc: ChainDocument | null;
  try {
    doc = await DoqtriRegistry.readDocument(docId);
  } catch {
    return { state: "unreachable", docId };
  }
  if (!doc) return { state: "not-anchored", docId };
  const [history, labels, signedBy] = await Promise.all([
    getDocumentHistory(docId).catch(() => null),
    loadPublicHeadings(docId, doc.contentHash).catch(() => null),
    loadSignedBy(docId, [doc.version]).catch(() => null),
  ]);
  const signed = signedBy?.get(doc.version);
  return summarize(docId, doc, history, labels, NETWORK, signed ? signed.length : null, botAddress());
}

/** "3 of 8 nodes verified", or null when there is nothing to count. */
export function progressLabel(nodes: NodeCounts | null): string | null {
  if (!nodes || nodes.total === 0) return null;
  return `${nodes.verified} of ${nodes.total} node${nodes.total === 1 ? "" : "s"} verified`;
}
