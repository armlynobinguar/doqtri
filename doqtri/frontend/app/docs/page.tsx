import type { Metadata } from "next";
import Link from "next/link";
import { OpenVaultLink } from "@/components/auth/open-vault-link";
import { DoqtriMark } from "@/components/brand/doqtri-mark";
import { BlockGlyph, type Glyph } from "@/components/brand/glyphs";
import { LegalLinks } from "@/components/legal/legal-links";
import { legalPagesLive } from "@/lib/legal";
import { CONTRACT_ID, IS_MAINNET, labContractUrl } from "@/lib/stellar/config";
import styles from "./docs.module.css";

export const metadata: Metadata = {
  title: "Docs · Doqtri",
  description:
    "How Doqtri works: write living documents, compile them into executable mindmaps, and anchor versions and node status on Stellar.",
};

const REPO = "https://github.com/armlynobinguar/doqtri";
const NETWORK = IS_MAINNET ? "Mainnet" : "Testnet";

const TOC: [id: string, label: string][] = [
  ["overview", "Overview"],
  ["quick-start", "Quick start"],
  ["notes", "Writing notes"],
  ["import", "Importing documents"],
  ["export", "Exporting notes"],
  ["mindmaps", "Mindmaps"],
  ["comments", "Comments"],
  ["due", "Owners & due dates"],
  ["anchor", "Anchoring on Stellar"],
  ["nodes", "Node status"],
  ["audit", "Public audit"],
  ["share", "Badge & embed"],
  ["diff", "Plan vs shipped"],
  ["signoff", "Review sign-off"],
  ["github", "Auto-verify from GitHub"],
  ["security", "Security & privacy"],
  ["contract", "Contract reference"],
  ["faq", "FAQ"],
];

const NOTE_SNIPPET = `## Doc ingest
Import the spec and the pricing notes. See [[Pricing]].

## Mindmap

## Ship proof
### Audit page`;

// Brand status colors: neutral → blue → green → purple.
const LIFECYCLE: [label: string, tone: string | undefined][] = [
  ["Planned", undefined],
  ["Building", "building"],
  ["Built", "verified"],
  ["Verified", "onchain"],
];

const BLOCKS: { glyph: Glyph; title: string; body: string }[] = [
  { glyph: "check", title: "Tested", body: "Each mindmap node moves Planned → Building → Built → Verified." },
  { glyph: "hash", title: "Shipped", body: "Every semantic change is hashed (SHA-256) and bumps a version." },
  { glyph: "stellar", title: "Anchored", body: "Hashes and node status live in the DoqtriRegistry contract." },
];

export default function DocsPage() {
  return (
    <div className={styles.page}>
      <header className={styles.nav}>
        <Link href="/" className={styles.brand} aria-label="Doqtri home">
          <DoqtriMark className={styles.brandMark} glow={false} title="" />
          <span>Doqtri</span>
          <span className={styles.brandTag}>Docs</span>
        </Link>
        <nav className={styles.navLinks} aria-label="Site">
          <Link href="/">Home</Link>
          <a href={REPO} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </nav>
        <div className={styles.navActions}>
          <OpenVaultLink size="sm" className={styles.cta} />
        </div>
      </header>

      <div className={styles.layout}>
        <aside className={styles.toc} aria-label="On this page">
          <p className={styles.tocTitle}>On this page</p>
          <ol>
            {TOC.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`}>{label}</a>
              </li>
            ))}
          </ol>
        </aside>

        <main className={styles.content}>
          <p className={styles.eyebrow}>Documentation</p>
          <h1 className={styles.title}>Doqtri docs</h1>
          <p className={styles.lede}>
            Living documents. Executable mindmaps. Planned vs shipped, proven on-chain. This guide covers everything
            from connecting a wallet to reading a document&rsquo;s record straight off the ledger.
          </p>

          <section id="overview" className={styles.section}>
            <h2>Overview</h2>
            <p>
              Teams plan in documents and ship somewhere else, so the doc says &ldquo;done&rdquo; long after reality
              moved on. Doqtri keeps the plan as markdown, compiles its headings into a mindmap whose nodes carry a
              build status, and anchors both on Stellar. Anyone can check what was planned and what shipped without
              trusting our database.
            </p>
            <ul className={styles.blocks}>
              {BLOCKS.map((b) => (
                <li key={b.title}>
                  <BlockGlyph glyph={b.glyph} className={styles.blockIcon} />
                  <strong>{b.title}</strong>
                  <span>{b.body}</span>
                </li>
              ))}
            </ul>
          </section>

          <section id="quick-start" className={styles.section}>
            <h2>Quick start</h2>
            <ol className={styles.steps}>
              <li>
                <strong>Install a Stellar wallet.</strong> <a href="https://varialwallet.com/" target="_blank" rel="noreferrer">Varial</a>{" "}
                works best; xBull, Lobstr, Hana, Klever, OneKey and HOT are also supported. Switch it to{" "}
                <b>Stellar {NETWORK}</b>.
              </li>
              <li>
                <strong>Connect.</strong> Click <b>Connect wallet</b> and pick your wallet. It then asks you to approve a{" "}
                <b>sign-in message</b> — this proves you own the account. It is not a transaction and costs nothing.
              </li>
              <li>
                <strong>Open your vault.</strong> Your notes, graph and mindmaps are private to your wallet.
              </li>
              {!IS_MAINNET && (
                <li>
                  <strong>Fund the account.</strong> Anchoring sends real (test) transactions, so the account needs XLM.
                  On testnet, use <b>Fund with Friendbot</b> in the ship panel; the account menu shows your balance.
                </li>
              )}
            </ol>
          </section>

          <section id="notes" className={styles.section}>
            <h2>Writing notes</h2>
            <p>Notes are markdown, and markdown is the source of truth — everything else is derived from it.</p>
            <ul className={styles.list}>
              <li>
                Headings (<code>#</code> to <code>######</code>) become <b>mindmap nodes</b>, nested by level under
                the note&rsquo;s title.
              </li>
              <li>
                <code>[[Another note]]</code> links notes. Links build the <b>global graph</b> and each note&rsquo;s
                backlinks.
              </li>
              <li>Edits save automatically. The mindmap and hash are recomputed from the text, so nothing goes stale.</li>
            </ul>
            <pre className={styles.code}>
              <code>
                {NOTE_SNIPPET.split("\n").map((line, i) => (
                  <span key={i} className={styles.line}>
                    {line}
                    {"\n"}
                  </span>
                ))}
              </code>
            </pre>
          </section>

          <section id="import" className={styles.section}>
            <h2>Importing documents</h2>
            <p>
              <b>Upload document</b> turns a PDF, DOCX, PPTX or text file (up to 20&nbsp;MB) into a note. The import
              runs in stages and shows each one as it happens:
            </p>
            <ol className={styles.pipeline}>
              <li>Upload — the original is archived privately first</li>
              <li>Extract — text and tables are pulled out</li>
              <li>Format — an AI pass adds headings and [[wikilinks]]</li>
              <li>Save — the note appears in your vault</li>
              <li>Mindmap — generated from the new headings</li>
            </ol>
            <p>If a stage fails, the import can be retried from the archived original without uploading again.</p>
          </section>

          <section id="export" className={styles.section}>
            <h2>Exporting notes</h2>
            <p>
              <b>Export notes</b>, in the workspace menu above your notes and in Settings, downloads every note of the
              workspace you&rsquo;re in as a zip. Anyone in the workspace can do it, viewers included.
            </p>
            <ul className={styles.list}>
              <li>
                One <code>.md</code> file per note, named after its title, so <code>[[links]]</code> keep working when
                you open the folder in Obsidian. Characters a file name can&rsquo;t have, such as <code>/</code> and{" "}
                <code>:</code>, become <code>-</code>.
              </li>
              <li>
                Each file is the note&rsquo;s exact text. If a note hasn&rsquo;t changed since you anchored it, its file
                has the same hash as its latest version on Stellar.
              </li>
              <li>
                <code>doqtri-export.json</code> lists each note&rsquo;s title, file, document id, dates and SHA-256 hash.
              </li>
            </ul>
            <p>Comments, owners and due dates, mindmap styles, node statuses, earlier versions and uploaded originals aren&rsquo;t in the zip.</p>
          </section>

          <section id="mindmaps" className={styles.section}>
            <h2>Mindmaps</h2>
            <ul className={styles.list}>
              <li>
                <b>Note mindmap</b> — in a note&rsquo;s Mindmap tab. Use <b>Build mindmap</b> (or <b>Rebuild</b>) and{" "}
                <b>Open full mindmap</b> for a full-screen view.
              </li>
              <li>
                <b>Global mindmap</b> — every note and the links between them, from the ribbon.
              </li>
              <li>Node ids are positional (<code>h0</code>, <code>h1</code>, …), which is what the contract stores.</li>
            </ul>
          </section>

          <section id="comments" className={styles.section}>
            <h2>Comments</h2>
            <p>
              Discuss a plan beside it. <b>Comments</b> in a note&rsquo;s right panel (under <b>Map</b> on a phone) holds
              a thread for each question, on the whole note or on one heading. In the Mindmap tab, the bubble beside a
              node opens its heading&rsquo;s threads and shows how many are open.
            </p>
            <ul className={styles.list}>
              <li>
                <b>Mention someone</b> — type <code>@</code> and pick a member of the workspace. They see a count on
                their account button and the comment under <b>Mentions</b> in the account menu.
              </li>
              <li>
                <b>Resolve</b> — an editor, or whoever started the thread, closes it. A reply opens it again.
              </li>
              <li>
                <b>Who can comment</b> — every member of the workspace, viewers included. You can edit and delete your
                own comments; admins can delete any.
              </li>
              <li>
                <b>Headings that move</b> — a thread follows its heading when you move or rename it. If the heading is
                deleted, the thread stays, marked <b>heading gone</b>.
              </li>
            </ul>
            <p>
              Comments aren&rsquo;t part of the note: they never change its hash, never go on-chain and never show on
              public pages.
            </p>
          </section>

          <section id="due" className={styles.section}>
            <h2>Owners &amp; due dates</h2>
            <p>
              Under <b>Owners &amp; dates</b> in a note&rsquo;s right panel, an editor gives the note or any heading an
              owner from the workspace and a due date. The Mindmap tab shows both beside the node, in red when it is
              late.
            </p>
            <ul className={styles.list}>
              <li>
                <b>Due</b> — in the ribbon (in the account menu on a phone): everything planned in the workspace, late
                first. Narrow it to <b>Mine</b> or to what has <b>No owner</b>.
              </li>
              <li>
                <b>Done</b> comes from Stellar, not from a checkbox: a heading is done once its Built or Verified status
                is on-chain, or once the whole mindmap was marked done after it was planned.
              </li>
              <li>
                <b>Late</b> means the day has passed where you are and the heading isn&rsquo;t done. Something due today
                isn&rsquo;t late yet.
              </li>
              <li>Both follow their heading when it moves or is renamed, like comments do.</li>
            </ul>
            <p>Owners and due dates stay in the workspace: they aren&rsquo;t anchored and public pages don&rsquo;t show them.</p>
          </section>

          <section id="anchor" className={styles.section}>
            <h2>Anchoring on Stellar</h2>
            <p>
              The ship panel anchors a note: it computes the SHA-256 of the note&rsquo;s markdown and records it in the
              DoqtriRegistry contract, signed by your wallet.
            </p>
            <ul className={styles.list}>
              <li>
                <b>Save &amp; anchor</b> — saves the note, then anchors exactly what was saved. The first anchor
                creates version <code>1</code> with you as owner; each later one anchors the new hash as the next
                version. It stays disabled while the note matches its latest anchor.
              </li>
              <li>
                The note&rsquo;s text never goes on-chain, only its hash. Earlier versions stay in the ledger&rsquo;s
                history.
              </li>
            </ul>
          </section>

          <section id="nodes" className={styles.section}>
            <h2>Node status</h2>
            <div className={styles.lifecycle} aria-label="Node lifecycle">
              {LIFECYCLE.map(([s, tone], i) => (
                <span key={s}>
                  {i > 0 && <span className={styles.arrow} aria-hidden>→</span>}
                  <span className={styles.pill} data-tone={tone}>
                    {s}
                  </span>
                </span>
              ))}
            </div>
            <p>
              For each node, the ship panel records a status, the tool that built it (n8n, Make, Retool, Langflow, …)
              and an artifact reference such as a workflow id. Status is tied to a version: if the note changed since it
              was anchored, update the hash first so the status describes the right plan.
            </p>
          </section>

          <section id="audit" className={styles.section}>
            <h2>Public audit</h2>
            <p>
              Every anchored document has a public page at <code>/d/&lt;docId&gt;</code> — no login needed. It reads
              the contract directly: current version, hash, owner, the version history, and each node&rsquo;s status.
            </p>
            <ul className={styles.list}>
              <li>
                <b>Show headings on public page</b> (ship panel) adds node labels, but only while your private note is
                byte-identical to the anchored version.
              </li>
              <li>
                <b>Hash check</b> — paste text or drop a file on the audit page to compare its SHA-256 with the anchored
                hash. It runs in your browser; nothing is uploaded.
              </li>
            </ul>
          </section>

          <section id="share" className={styles.section}>
            <h2>Badge &amp; embed</h2>
            <p>
              Show an anchored document&rsquo;s proof wherever its plan is read. Open <b>Share / Embed</b> on the audit
              page or in the ship panel to copy a snippet and preview it.
            </p>
            <ul className={styles.list}>
              <li>
                <b>README badge</b> — <code>/api/badge/&lt;docId&gt;</code> is an SVG reading &ldquo;Verified on
                Stellar&rdquo; once every node with a status is Verified, and &ldquo;Anchored on Stellar&rdquo; before
                that, with the version and the count. It reads the ledger, like the audit page, and refreshes within a
                few minutes of a new anchor.
              </li>
              <li>
                <b>Embeddable card</b> — <code>/embed/d/&lt;docId&gt;</code> shows the latest version and when it was
                anchored, planned vs shipped as a bar, the network, the transaction on Stellar Expert and a link to the
                audit page. Add <code>?theme=light</code> for a light card. Any site may frame it; no other page of
                Doqtri can be framed this way.
              </li>
              <li>
                <b>Notion and other sites</b> — paste the card&rsquo;s link into Notion&rsquo;s <code>/embed</code>.
                Sites that use oEmbed find <code>/api/oembed</code> from the audit or card page.
              </li>
              <li>
                <b>Privacy</b> — the badge and card show only what the audit page shows. The note&rsquo;s title appears
                only with <b>Show headings on public page</b> on, while the note matches its anchored version.
              </li>
            </ul>
          </section>

          <section id="diff" className={styles.section}>
            <h2>Plan vs shipped</h2>
            <p>
              <code>/d/&lt;docId&gt;/diff?from=v2&amp;to=v5</code> compares two anchored versions; with no versions
              given it compares the previous with the latest. Open it from <b>Compare versions</b> on the audit page or
              in the ship panel&rsquo;s version history, and share the URL.
            </p>
            <ul className={styles.list}>
              <li>
                <b>From the ledger</b> — each version&rsquo;s hash and transaction, and every node&rsquo;s status as of
                that version. Status changes, nodes that first got a status, and how many moved to Verified are proven
                on-chain, each linked to its transaction.
              </li>
              <li>
                <b>From hash-matched text</b> — headings are not on-chain, only the hash of the note. Added, dropped,
                renamed and moved headings are shown when both versions&rsquo; text is known: the owner&rsquo;s
                published headings for the latest version, Doqtri&rsquo;s stored copy of a version, or a{" "}
                <code>.md</code> copy you add, which is hashed in your browser and used only if it is exactly what was
                anchored.
              </li>
              <li>
                <b>Stored copies, checked against the chain</b> — the text of each version is stored when you anchor it
                (the ship panel&rsquo;s version history marks it <i>text ✓</i>), and you can add a past version&rsquo;s{" "}
                <code>.md</code> there: it is stored only if its SHA-256 is that version&rsquo;s anchored hash. Before a
                stored copy is used it is hashed again and compared with the ledger: <i>verified against chain</i>, or{" "}
                <i>mismatch</i>, which is never used. Visitors see stored copies only as you publish them: with{" "}
                <b>Publish anchored versions&rsquo; text</b> on, their browser receives the text and checks it; with
                only <b>Show headings on public page</b> on, Doqtri&rsquo;s server checks it and sends the headings
                alone. Both are off by default, and only a workspace admin can turn them on.
              </li>
              <li>
                <b>Without headings</b> nodes are compared by position (<code>root</code>, <code>h0</code>,{" "}
                <code>h1</code>, …). A heading inserted above another shifts its position, so the page says when it is
                comparing this way.
              </li>
            </ul>
          </section>

          <section id="signoff" className={styles.section}>
            <h2>Review sign-off</h2>
            <p>
              Ask someone to sign off on an anchored version. Their acceptance is a write-once attestation on the
              DoqtriSignoff contract, signed by their own wallet, so it can&rsquo;t be added or changed by Doqtri.
            </p>
            <ul className={styles.list}>
              <li>
                <b>Invite</b> — in the ship panel&rsquo;s <b>Reviewers</b>, enter a Stellar address (<code>G…</code> or{" "}
                <code>C…</code>) or the email of a Doqtri account with a passkey wallet. Workspace admins can invite; the
                note&rsquo;s on-chain owner then signs once to name them on-chain (<b>Name on-chain</b>, or right away
                when the owner invites).
              </li>
              <li>
                <b>Sign off</b> — reviewers find the note under <b>Reviews</b> in their account menu and sign
                &ldquo;Sign off on version N&rdquo; on its audit page, with Freighter or their passkey wallet. An optional
                note goes on-chain only as its SHA-256.
              </li>
              <li>
                <b>Status</b> — each version shows <i>waiting for sign-off (1/2)</i> until every reviewer has signed,
                then <i>signed off</i>. The audit page lists who signed, each with its transaction on Stellar Expert,
                and the badge, embed card and plan vs shipped page say <i>Signed off by N</i>.
              </li>
              <li>
                <b>From the chain</b> — reviewers and sign-offs are always read from the contract. Invites only record
                who was asked; a removed reviewer&rsquo;s past sign-off stays on the ledger and still counts in{" "}
                <i>Signed off by N</i>.
              </li>
            </ul>
          </section>

          <section id="github" className={styles.section}>
            <h2>Auto-verify from GitHub</h2>
            <p>
              Link a node to a pull request (ship panel → GitHub), connect the repository, and the node moves by itself:
              to <b>Built</b> when the PR is merged, and to <b>Verified</b> once every check on its head commit is green.
              A node only moves forward; a Verified node is never moved back.
            </p>
            <ul className={styles.list}>
              <li>
                <b>Connect</b> — a workspace admin opens <b>GitHub auto-verify</b> in the account menu, enters{" "}
                <code>owner/name</code>, and adds the webhook on GitHub with the payload URL and secret shown there
                (content type JSON; events <code>pull_request</code>, <code>check_suite</code> and{" "}
                <code>status</code>). The page lists recent deliveries and what each did.
              </li>
              <li>
                <b>Anchor automatically, or with one tap</b> — with auto-anchor on, the Doqtri GitHub bot signs the
                status on-chain at once. Turning it on is one signature that makes the bot an editor of the workspace on
                the registry; <b>Revoke the bot</b> takes that away. Off, or for a personal workspace, the moves wait in
                the note&rsquo;s ship panel under <b>From GitHub</b>, and you anchor them all with one signature.
              </li>
              <li>
                <b>What the bot may do</b> — on-chain, an editor could change more than statuses. Doqtri&rsquo;s server
                only ever has the bot call <code>set_node_status_as</code>, to Built or Verified, forward only, for nodes
                linked to the PR, and never changes a note&rsquo;s hash. Every status it writes carries its signature, so
                the audit page, the plan vs shipped page and the badge say <i>auto-verified by GitHub (bot G…)</i> with
                links to the PR and its checks.
              </li>
              <li>
                <b>Safety</b> — deliveries must carry GitHub&rsquo;s signature (checked in constant time); other events
                are refused; each delivery is processed once; and the PR is read from GitHub&rsquo;s API before anything
                moves, so a delivery alone can&rsquo;t move a node.
              </li>
            </ul>
          </section>

          <section id="security" className={styles.section}>
            <h2>Security &amp; privacy</h2>
            <ul className={styles.list}>
              <li>
                <b>Sign-in needs your signature.</b> Knowing a wallet address isn&rsquo;t enough: the wallet must sign a
                one-time, five-minute sign-in message.
              </li>
              <li>
                <b>Notes are private.</b> Row-level security limits every note and import to its owner; uploads sit in
                a private storage bucket.
              </li>
              <li>
                <b>Stored versions stay private.</b> The text of each anchored version is kept for the diff, readable by
                your workspace only, unless an admin publishes it.
              </li>
              <li>
                <b>On-chain data is public and permanent.</b> Your note&rsquo;s text is never written. What is: hashes,
                document and node ids, statuses, tool names and artifact references (including the GitHub or qdit link
                behind a synced status), wallet addresses, and workspace and marketplace records. Anything anchored
                can&rsquo;t be deleted from the ledger.
              </li>
              <li>
                <b>Every write is yours.</b> The contract requires the document owner&rsquo;s signature for each change.
              </li>
            </ul>
          </section>

          <section id="contract" className={styles.section}>
            <h2>Contract reference</h2>
            <p>
              DoqtriRegistry on Stellar {NETWORK}:{" "}
              <a href={labContractUrl()} target="_blank" rel="noreferrer" className={styles.mono}>
                {CONTRACT_ID}
              </a>
            </p>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Function</th>
                    <th>Auth</th>
                    <th>What it does</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><code>anchor(owner, doc_id, content_hash, nodes)</code></td>
                    <td>owner</td>
                    <td>
                      Register or update the document (a new version only if the text changed) and set up to 32
                      node statuses, in one transaction. Used by Mark mindmap done.
                    </td>
                  </tr>
                  <tr>
                    <td><code>register_document(owner, doc_id, content_hash)</code></td>
                    <td>owner</td>
                    <td>Anchor a new document at version 1</td>
                  </tr>
                  <tr>
                    <td><code>update_document(doc_id, new_hash)</code></td>
                    <td>owner</td>
                    <td>Anchor a new hash; returns the next version</td>
                  </tr>
                  <tr>
                    <td><code>set_node_status(doc_id, node_id, status, tool, artifact_ref)</code></td>
                    <td>owner</td>
                    <td>Record a node&rsquo;s lifecycle step</td>
                  </tr>
                  <tr>
                    <td><code>get_document(doc_id)</code></td>
                    <td>—</td>
                    <td>Read a document&rsquo;s anchored state</td>
                  </tr>
                  <tr>
                    <td><code>get_node(doc_id, node_id)</code></td>
                    <td>—</td>
                    <td>Read a node&rsquo;s build record</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className={styles.note}>
              Events: <code>(doqtri, register)</code>, <code>(doqtri, update)</code>, <code>(doqtri, node)</code>, each
              carrying the <code>doc_id</code>. Architecture diagrams are in the{" "}
              <a href={`${REPO}#architecture`} target="_blank" rel="noreferrer">README</a>.
            </p>
          </section>

          <section id="faq" className={styles.section}>
            <h2>FAQ</h2>
            <dl className={styles.faq}>
              <dt>Does signing in cost anything?</dt>
              <dd>No. The sign-in message is not a transaction. Only anchoring and node updates are transactions.</dd>
              <dt>My wallet says it can&rsquo;t sign messages.</dt>
              <dd>Albedo and Rabet don&rsquo;t support message signing yet. Use Varial or another supported wallet.</dd>
              <dt>Can I delete an anchored version?</dt>
              <dd>
                No. Once a note is anchored it can&rsquo;t be deleted from your vault, and the hash and statuses already
                on the ledger stay there — that permanence is what makes them proof.
              </dd>
              <dt>Why does the public page show node ids instead of headings?</dt>
              <dd>
                Headings are private unless you turn on <b>Show headings on public page</b> and the note matches the
                anchored version exactly.
              </dd>
            </dl>
          </section>

          <div className={styles.footerCta}>
            <DoqtriMark className={styles.footerMark} />
            <p>Tested vs Shipped, Block by Block.</p>
            <div className={styles.navActions}>
              <OpenVaultLink size="lg" label="Open your vault" className={styles.cta} />
            </div>
          </div>
          {legalPagesLive() && <LegalLinks className="text-muted-foreground mt-6 text-base" />}
        </main>
      </div>
    </div>
  );
}
