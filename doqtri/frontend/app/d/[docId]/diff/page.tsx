import type { Metadata } from "next";
import Link from "next/link";
import { PlanDiffView, type DiffSide } from "@/components/audit/plan-diff-view";
import { DoqtriMark } from "@/components/brand/doqtri-mark";
import { StatusTag } from "@/components/ui/status-tag";
import { loadPublicMindmap } from "@/lib/audit/public-headings";
import { DOC_ID } from "@/lib/audit/summary";
import { shortHash } from "@/lib/audit/embed";
import { chainStateAt, comparableVersions } from "@/lib/plan-diff/chain-state";
import { headingNodes } from "@/lib/plan-diff/snapshot";
import { diffHref, resolveRange } from "@/lib/plan-diff/url";
import { loadPublicSnapshots, type PublicSnapshot } from "@/lib/snapshots/public";
import { loadSignedBy, signedOffByLabel } from "@/lib/signoff/progress";
import { botAddress } from "@/lib/github/bot-address";
import { DoqtriRegistry, type ChainDocument } from "@/lib/stellar/contract-client";
import { IS_MAINNET, expertTxUrl } from "@/lib/stellar/config";
import { getDocumentHistory, type ChainVersion, type DocumentHistory } from "@/lib/stellar/history";

/*
 * Plan vs shipped between two anchored versions (WP-4.8, DOQ-73), at
 * /d/<docId>/diff?from=v2&to=v5. Public, like the audit page, and built
 * from the same reads: versions and node statuses from the ledger, and
 * heading names only where a hash proves them (the owner's published note
 * for the latest version, or a copy the viewer adds in the browser). See
 * lib/plan-diff for what each version holds on-chain and what it does not.
 * Doqtri's stored copy of any version (DOQ-74) is passed on as the owner
 * published it, and used only once verified against chain (lib/snapshots).
 */
export const revalidate = 30;

export const metadata: Metadata = {
  title: "Doqtri plan vs shipped",
  description: "Compare two anchored versions of a Doqtri plan, checked against Stellar.",
};

type Loaded =
  | { state: "invalid" | "not-anchored" | "unreachable" }
  | { state: "anchored"; doc: ChainDocument; history: DocumentHistory | null; title: string | null; published: DiffSide["published"] };

async function load(docId: string): Promise<Loaded> {
  if (!DOC_ID.test(docId)) return { state: "invalid" };
  let doc: ChainDocument | null;
  try {
    doc = await DoqtriRegistry.readDocument(docId);
  } catch {
    return { state: "unreachable" };
  }
  if (!doc) return { state: "not-anchored" };
  const [history, tree] = await Promise.all([
    getDocumentHistory(docId).catch(() => null),
    loadPublicMindmap(docId, doc.contentHash).catch(() => null),
  ]);
  return {
    state: "anchored",
    doc,
    history,
    title: tree?.label.trim() || null,
    published: tree ? headingNodes(tree) : null,
  };
}

function formatDate(value: string): string {
  return (
    new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC"
  );
}

/**
 * Doqtri's stored copies of the two versions (DOQ-74), as the owner
 * published them; an empty map when there are none or they can't be read.
 */
async function loadStored(
  docId: string,
  versions: { version: number; contentHash: string }[],
  rootLabel: string,
): Promise<Map<number, PublicSnapshot>> {
  return loadPublicSnapshots(docId, versions, rootLabel).catch(() => new Map<number, PublicSnapshot>());
}

export default async function DiffPage(props: PageProps<"/d/[docId]/diff">) {
  const [{ docId }, query] = await Promise.all([props.params, props.searchParams]);
  const loaded = await load(docId);
  const [stored, signed] =
    loaded.state === "anchored"
      ? await Promise.all([storedFor(docId, query, loaded), signedFor(docId, query, loaded)])
      : [new Map<number, PublicSnapshot>(), new Map<number, string[]>()];
  const network = IS_MAINNET ? "Mainnet" : "Testnet";

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 sm:px-6 [--mark-fill:var(--brand-elevated)]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="inline-flex items-center gap-2 text-[17px] font-extrabold tracking-[-0.045em]">
          <DoqtriMark className="h-auto w-7" glow={false} title="" />
          Doqtri <span className="eyebrow ml-1 text-[10px]">plan vs shipped</span>
        </Link>
        <StatusTag tone="onchain">Stellar {network}</StatusTag>
      </header>

      <div className="grid gap-2">
        <Link href={`/d/${encodeURIComponent(docId)}`} className="text-primary text-[13px] underline-offset-2 hover:underline">
          ← Audit page
        </Link>
        <h1 className="display text-3xl sm:text-4xl">{loaded.state === "anchored" && loaded.title ? loaded.title : "Plan vs shipped"}</h1>
        <p className="text-muted-foreground font-mono text-[12px] break-all">{docId}</p>
      </div>

      {loaded.state === "anchored" ? (
        <Compare docId={docId} query={query} stored={stored} signed={signed} {...loaded} />
      ) : (
        <Empty
          title={{ invalid: "Not a Doqtri document id", "not-anchored": "Not anchored", unreachable: "Ledger unreachable" }[loaded.state]}
          body={
            {
              invalid: "A document id is letters, digits, dashes and underscores.",
              "not-anchored": "No record for this document exists on the Stellar ledger.",
              unreachable: "The Stellar network could not be queried just now. Try again in a moment.",
            }[loaded.state]
          }
        />
      )}
    </main>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <section className="glass grid gap-2 rounded-2xl px-6 py-7" data-testid="diff-empty">
      <h2 className="display text-2xl">{title}</h2>
      <p className="text-muted-foreground text-[14px]">{body}</p>
    </section>
  );
}

/** The two versions this request compares, when it can compare any. */
function pickedVersions(query: Record<string, string | string[] | undefined>, loaded: Extract<Loaded, { state: "anchored" }>): ChainVersion[] {
  if (!loaded.history || loaded.history.incomplete) return [];
  const versions = comparableVersions(loaded.history);
  const range = resolveRange({ from: query.from, to: query.to }, versions.map((v) => v.version));
  if (!range.ok) return [];
  return versions.filter((v) => v.version === range.from || v.version === range.to);
}

/** The stored copies of the two versions this request compares, when it can compare any. */
async function storedFor(
  docId: string,
  query: Record<string, string | string[] | undefined>,
  loaded: Extract<Loaded, { state: "anchored" }>,
): Promise<Map<number, PublicSnapshot>> {
  const picked = pickedVersions(query, loaded);
  return picked.length ? loadStored(docId, picked, loaded.title ?? "") : new Map();
}

/** Who signed each of the two versions on DoqtriSignoff (DOQ-75); empty when unknown. */
async function signedFor(
  docId: string,
  query: Record<string, string | string[] | undefined>,
  loaded: Extract<Loaded, { state: "anchored" }>,
): Promise<Map<number, string[]>> {
  const picked = pickedVersions(query, loaded);
  if (!picked.length) return new Map();
  return loadSignedBy(
    docId,
    picked.map((v) => v.version),
  ).catch(() => new Map<number, string[]>());
}

function Compare({
  docId,
  query,
  doc,
  history,
  title,
  published,
  stored,
  signed,
}: {
  docId: string;
  query: Record<string, string | string[] | undefined>;
  doc: ChainDocument;
  history: DocumentHistory | null;
  title: string | null;
  published: DiffSide["published"];
  stored: Map<number, PublicSnapshot>;
  signed: Map<number, string[]>;
}) {
  if (!history) {
    return <Empty title="History unavailable" body="The version history could not be read from Horizon right now. Try again in a moment." />;
  }
  if (history.incomplete) {
    return (
      <Empty
        title="Versions cannot be numbered"
        body={`The contract reports v${doc.version}, but only ${history.versions.length} of its transactions were found, so versions cannot be compared reliably. The audit page shows what was found.`}
      />
    );
  }
  const versions = comparableVersions(history);
  const range = resolveRange({ from: query.from, to: query.to }, versions.map((v) => v.version));
  if (!range.ok) {
    return <Empty title="Only one version" body={`This document has ${versions.length === 1 ? "one anchored version" : "no anchored versions"} so far, so there is nothing to compare yet.`} />;
  }

  const byVersion = new Map(versions.map((v) => [v.version, v]));
  const side = (version: number): DiffSide => {
    const v = byVersion.get(version)!;
    return {
      version,
      contentHash: v.contentHash,
      txHash: v.txHash,
      state: [...chainStateAt(history.nodeEvents, version).entries()],
      published: published && v.contentHash === doc.contentHash ? published : null,
      snapshot: stored.get(version) ?? null,
    };
  };
  const from = side(range.from);
  const to = side(range.to);

  return (
    <>
      <form method="get" action={`/d/${encodeURIComponent(docId)}/diff`} className="flex flex-wrap items-end gap-3 text-[13px]" data-testid="diff-picker">
        <VersionSelect name="from" label="From" versions={versions} value={range.from} />
        <VersionSelect name="to" label="To" versions={versions} value={range.to} />
        <button
          type="submit"
          className="h-9 rounded-[10px] border border-[var(--glass-lo)] bg-[var(--glass-strong)] px-3 font-medium hover:border-[var(--glass-hi)]"
        >
          Compare
        </button>
        <Link className="text-primary ml-auto underline-offset-2 hover:underline" href={diffHref(docId, range.from, range.to)}>
          Link to this comparison
        </Link>
      </form>
      {range.notice ? (
        <p className="text-warning text-[13px]" data-testid="diff-notice">
          {range.notice}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <VersionCard label="From" version={byVersion.get(range.from)!} signedBy={signed.get(range.from) ?? []} />
        <VersionCard label="To" version={byVersion.get(range.to)!} signedBy={signed.get(range.to) ?? []} />
      </div>

      <PlanDiffView key={`${range.from}-${range.to}`} from={from} to={to} title={title} bot={botAddress()} />

      <section className="glass grid gap-5 rounded-2xl px-6 py-5 text-[13px] sm:grid-cols-2">
        <div className="grid content-start gap-1.5">
          <h2 className="eyebrow text-foreground/80">Proven on-chain</h2>
          <ul className="text-muted-foreground list-disc space-y-1 pl-4">
            <li>Each version&apos;s hash, when it was anchored, and by which wallet.</li>
            <li>Every node status and the transaction that set it, so each status change above is the ledger&apos;s.</li>
          </ul>
        </div>
        <div className="grid content-start gap-1.5">
          <h2 className="eyebrow text-foreground/80">Not on-chain</h2>
          <ul className="text-muted-foreground list-disc space-y-1 pl-4">
            <li>
              Headings. Only the hash is anchored, so added, dropped, renamed and moved headings come from text whose
              hash matches: your copy, the owner&apos;s published note, or Doqtri&apos;s stored copy of that version.
              A stored copy is used only after it is verified against chain; a mismatch is never used.
            </li>
            <li>Headings that never had a status: the ledger has no record of them.</li>
          </ul>
        </div>
      </section>
    </>
  );
}

function VersionSelect({ name, label, versions, value }: { name: string; label: string; versions: ChainVersion[]; value: number }) {
  return (
    <label className="grid gap-1">
      <span className="eyebrow text-[10px]">{label}</span>
      <select
        name={name}
        defaultValue={`v${value}`}
        className="h-9 rounded-[10px] border border-[var(--glass-lo)] bg-[var(--glass)] px-2 font-mono"
      >
        {[...versions].reverse().map((v) => (
          <option key={v.version} value={`v${v.version}`}>
            v{v.version} · {formatDate(v.closedAt)}
          </option>
        ))}
      </select>
    </label>
  );
}

function VersionCard({ label, version, signedBy }: { label: string; version: ChainVersion; signedBy: string[] }) {
  const signedLabel = signedOffByLabel(signedBy.length);
  return (
    <div className="glass grid gap-1 rounded-2xl px-4 py-3 text-[13px]" data-testid={`diff-version-${label.toLowerCase()}`}>
      <span className="flex items-center justify-between gap-2">
        <span className="eyebrow text-[10px]">{label}</span>
        {signedLabel ? (
          <StatusTag tone="verified" title={`Reviewers on DoqtriSignoff: ${signedBy.join(", ")}`} data-testid="diff-version-signed">
            {signedLabel}
          </StatusTag>
        ) : null}
      </span>
      <span className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-[15px] font-semibold">v{version.version}</span>
        <a className="text-primary underline-offset-2 hover:underline" href={expertTxUrl(version.txHash)} target="_blank" rel="noreferrer">
          Stellar Expert →
        </a>
      </span>
      <span className="text-muted-foreground font-mono text-[12px]" title={version.contentHash}>
        {shortHash(version.contentHash, 8)} · {formatDate(version.closedAt)}
      </span>
    </div>
  );
}
