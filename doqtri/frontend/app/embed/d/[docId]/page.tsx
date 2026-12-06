import type { Metadata } from "next";
import { DoqtriMark } from "@/components/brand/doqtri-mark";
import { auditUrl, embedUrl, oembedUrl, parseEmbedTheme, progressShares, shortHash } from "@/lib/audit/embed";
import { loadAuditSummary, progressLabel, type AnchoredSummary, type AuditSummary } from "@/lib/audit/summary";
import { signedOffByLabel } from "@/lib/signoff/progress";
import { expertTxUrl } from "@/lib/stellar/config";
import { SITE_URL } from "@/lib/site-url";
import styles from "./embed.module.css";

/*
 * The embeddable proof card (WP-4.8, DOQ-72): a small page made to sit in an
 * iframe on a README site, a Notion page or a blog. It shows what the public
 * audit page shows, in brief, from the same reads (lib/audit/summary.ts):
 * the latest anchored version and when, planned vs shipped as a bar of the
 * nodes' on-chain statuses, the network, the anchoring transaction and a
 * link to the full audit page. The title appears only when the owner made
 * the headings public, as on the audit page.
 *
 * This route alone may be framed by any site (next.config.ts). The proxy
 * skips it, so it neither reads nor sets cookies. Links open in a new tab,
 * never inside the host page's frame; they are relative, so a preview
 * deployment's card links to its own audit page.
 */
export const revalidate = 60;

export async function generateMetadata(props: PageProps<"/embed/d/[docId]">): Promise<Metadata> {
  const { docId } = await props.params;
  return {
    title: "Doqtri proof on Stellar",
    description: "Planned vs shipped for this document, anchored on Stellar.",
    robots: { index: false, follow: false },
    alternates: {
      types: { "application/json+oembed": oembedUrl(SITE_URL, embedUrl(SITE_URL, docId)) },
    },
  };
}

function formatDate(seconds: number): string {
  return (
    new Date(seconds * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC"
  );
}

export default async function EmbedPage(props: PageProps<"/embed/d/[docId]">) {
  const [{ docId }, query] = await Promise.all([props.params, props.searchParams]);
  const theme = parseEmbedTheme(query.theme);
  const summary = await loadAuditSummary(docId);
  return (
    <main className={styles.frame} data-theme={theme} data-testid="embed-card">
      <div className={styles.card}>
        <div className={styles.top}>
          <a className={styles.brand} href="/" target="_blank" rel="noopener noreferrer">
            <DoqtriMark className="h-auto w-5" glow={false} title="" />
            Doqtri
          </a>
          <span className={styles.network}>Stellar {summary.state === "anchored" && summary.network === "mainnet" ? "Mainnet" : "Testnet"}</span>
        </div>
        {summary.state === "anchored" ? <Anchored summary={summary} /> : <NotAnchored summary={summary} />}
      </div>
    </main>
  );
}

function Anchored({ summary }: { summary: AnchoredSummary }) {
  const nodes = summary.nodes;
  const shares = nodes ? progressShares(nodes) : null;
  const progress = progressLabel(nodes);
  return (
    <>
      <div>
        <h1 className={styles.title} title={summary.title ?? undefined}>
          {summary.title ?? "Anchored document"}
        </h1>
        <p className={styles.meta}>
          <span className={styles.mono}>v{summary.version}</span> anchored {formatDate(summary.updatedAt)}
          {summary.signedOffBy ? (
            <span data-testid="embed-signed-off">
              {" "}
              · {signedOffByLabel(summary.signedOffBy)}
            </span>
          ) : null}
        </p>
      </div>
      {shares && nodes && nodes.total > 0 ? (
        <div style={{ display: "grid", gap: 6 }}>
          <div
            className={styles.bar}
            role="img"
            aria-label={`Planned vs shipped: ${nodes.verified} verified, ${nodes.built} built, ${nodes.building} building, ${nodes.planned} planned`}
          >
            <span className={styles.verified} style={{ width: `${shares.verified}%` }} />
            <span className={styles.built} style={{ width: `${shares.built}%` }} />
            <span className={styles.building} style={{ width: `${shares.building}%` }} />
          </div>
          <div className={styles.legend}>
            <span>Planned vs shipped</span>
            <span>{progress}</span>
          </div>
        </div>
      ) : (
        <p className={styles.meta}>
          {nodes ? "No node statuses recorded yet." : "Node statuses could not be read just now."}
        </p>
      )}
      <div className={styles.links}>
        {summary.txHash ? (
          <span>
            tx{" "}
            <a className={styles.mono} href={expertTxUrl(summary.txHash)} target="_blank" rel="noopener noreferrer">
              {shortHash(summary.txHash)}
            </a>
          </span>
        ) : (
          <span className={styles.mono} title={summary.contentHash}>
            sha256 {shortHash(summary.contentHash)}
          </span>
        )}
        <a href={auditUrl("", summary.docId)} target="_blank" rel="noopener noreferrer">
          Open audit page →
        </a>
      </div>
    </>
  );
}

const EMPTY_COPY: Record<Exclude<AuditSummary["state"], "anchored">, { title: string; body: string }> = {
  invalid: { title: "Not a Doqtri document", body: "This link does not name a document." },
  "not-anchored": { title: "Not anchored", body: "The Stellar ledger has no record of this document yet." },
  unreachable: { title: "Ledger unreachable", body: "Stellar could not be read just now. This says nothing about the document." },
};

function NotAnchored({ summary }: { summary: Exclude<AuditSummary, AnchoredSummary> }) {
  const copy = EMPTY_COPY[summary.state];
  return (
    <>
      <div>
        <h1 className={styles.title}>{copy.title}</h1>
        <p className={styles.meta}>{copy.body}</p>
      </div>
      {summary.state === "invalid" ? null : (
        <div className={styles.links}>
          <span />
          <a href={auditUrl("", summary.docId)} target="_blank" rel="noopener noreferrer">
            Open audit page →
          </a>
        </div>
      )}
    </>
  );
}
