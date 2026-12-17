<p align="center">
  <img src="doqtri/image/doqtri-logo.png" alt="Doqtri" width="120" height="120" />
</p>

<h1 align="center">Doqtri</h1>

<p align="center">
  <strong>Planned vs shipped, proven on-chain.</strong><br />
  Living documents → executable mindmaps → a ledger-true receipt on Stellar
</p>

<p align="center">
  Write your plan in markdown and its headings become a mindmap. Track every node from
  Planned to Verified, link it to the pull request that shipped it, and anchor every version's
  hash on <a href="https://stellar.org">Stellar</a> so anyone can check what was planned and what shipped.
</p>

<p align="center">
  <a href="https://www.doqtri.xyz"><img src="https://img.shields.io/badge/◆_Live_app-doqtri.xyz-000000?style=for-the-badge" alt="Live app" /></a>
  <a href="https://www.doqtri.xyz/docs"><img src="https://img.shields.io/badge/⌘_Docs-4B5563?style=for-the-badge" alt="Docs" /></a>
  <a href="https://drive.google.com/file/d/1Fr_7cFn6m7hc4HesTbZ2Wlbp2i3bljXk/view?usp=sharing"><img src="https://img.shields.io/badge/▶_Demo_video-EA4335?style=for-the-badge&logo=googledrive&logoColor=white" alt="Demo video" /></a>
  <a href="https://docs.google.com/presentation/d/14KDwpFrQ6QjlT4QC-vzjSss-0-tO6tocOBNSyBOhi8w/edit?usp=sharing"><img src="https://img.shields.io/badge/Pitch_deck-F4B400?style=for-the-badge&logo=googleslides&logoColor=white" alt="Pitch deck" /></a>
  <a href="https://x.com/usedoqtri"><img src="https://img.shields.io/badge/@usedoqtri-000000?style=for-the-badge&logo=x&logoColor=white" alt="Doqtri on X" /></a>
</p>

<p align="center">
  <a href="https://stellar.expert/explorer/testnet/contract/CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ"><img src="https://img.shields.io/badge/Stellar-Testnet_Contract_(live_app)-7D00FF?style=for-the-badge&logo=stellar&logoColor=white" alt="Stellar testnet contract" /></a>
  <a href="https://stellar.expert/explorer/public/contract/CCP5KFIWLUNPV2G7ATBKFMIZF54JYRC343P5JCTARC4PRTGM23IU6ET4"><img src="https://img.shields.io/badge/Stellar-Mainnet_Contract-00B050?style=for-the-badge&logo=stellar&logoColor=white" alt="Stellar mainnet contract" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-1FA971?style=for-the-badge" alt="MIT" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Rust-000000?style=flat-square&logo=rust&logoColor=white" alt="Rust" />
  <img src="https://img.shields.io/badge/Soroban-7D00FF?style=flat-square&logo=stellar&logoColor=white" alt="Soroban" />
  <img src="https://img.shields.io/badge/Next.js_16-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/React_19-20232A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Supabase-3FCF8E?style=flat-square&logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/Passkeys-0B0D10?style=flat-square&logo=webauthn&logoColor=white" alt="Passkeys" />
</p>

<p align="center">
  <a href="https://www.doqtri.xyz"><img src="docs/screenshots/landing.png" alt="Doqtri landing page: Planned vs shipped, proven on-chain" width="900" /></a>
</p>

---

## Contents

- [Try it in 30 seconds](#try-it-in-30-seconds)
- [Problem](#problem) · [Solution](#solution) · [Features](#features)
- [How verification works](#how-verification-works) · [Architecture](#architecture)
- [Deployed contracts](#deployed-contracts) · [Contract interface](#contract-interface)
- [Quick start: app](#quick-start--app-doqtrifrontend) · [Quick start: contract](#quick-start--contract)
- [Tech stack](#tech-stack) · [Repository layout](#repository-layout) · [CI](#ci) · [Operations](#operations)
- [User testing](#user-testing) · [Roadmap](#roadmap) · [License](#license)

## Try it in 30 seconds

1. Open **[doqtri.xyz](https://www.doqtri.xyz)** and sign up with email. No browser extension needed:
   a passkey (Face ID, fingerprint or device PIN) creates your Stellar wallet. Prefer Freighter?
   Use **Connect wallet** instead.
2. Click the template icon in the vault and pick one of 15 starters, such as a roadmap, grant
   proposal or sprint plan. Its headings become your mindmap instantly.
3. Hit **Save & anchor**. The note's hash is written to Stellar testnet, and its public audit page
   at `/d/[docId]` shows the receipt to anyone, logged in or not.

## Problem

Teams plan in living documents (Google Docs, Notion, markdown vaults), then ship the work in
n8n, Make, Retool, Langflow and scattered repos. That creates a trust gap:

- **Plans and reality diverge.** The doc says “done”; the workflow was never built.
- **Progress is unverifiable.** “Shipped” badges live in private app state anyone can edit.
- **No shared receipt.** Stakeholders can’t independently check which version of the plan was
  active, or which mindmap nodes actually went live.
- **Audit trails rot.** Screenshots and status meetings don’t survive handoffs, vendor churn, or
  “we’ll update the doc later.”

In short: **you can’t prove planned vs shipped.**

## Solution

**Doqtri** is Obsidian for executable plans, with Stellar as the proof layer.

| Layer | What it does |
| --- | --- |
| **Vault + editor** | Write the plan in markdown, or import a PDF/DOCX; headings compile into a mindmap |
| **Executable mindmap** | Each node tracks Planned → Building → Built → Verified |
| **Ship panel** | Link a node to the GitHub issue or PR (or n8n / Make / Retool / Langflow build) that shipped it |
| **DoqtriRegistry (Soroban)** | Anchors SHA-256 document hashes and node status on Stellar, with owner auth |
| **Public audit** | Anyone opens `/d/[docId]` and reads the history from the ledger, not from our database |

Every semantic change bumps an on-chain version; every shipped node leaves a receipt.

## Features

**Write and plan**
- Obsidian-style vault: markdown notes, `[[wikilinks]]`, a global graph and a per-note mindmap
- **Template gallery:** 15 starter notes (roadmaps, sprints, grant proposals, contract launches,
  research, postmortems…) with a live preview of each mindmap
- **Imports that never lose your file:** PDF/DOCX → markdown with live per-step progress,
  retries, and an “import without AI” fallback
- Rename and delete notes; anchored notes are protected from deletion
- **Comments and @mentions:** a thread on a note or any of its headings, opened from the mindmap too; mentions
  reach people through a count on their account button and a Mentions page. Threads follow their heading
  when it moves, and never touch the note's hash
- **Owners and due dates:** give any heading an owner and a date; the mindmap shows both, and a **Due** page
  lists the workspace's late, upcoming and finished work. Finished means Built or Verified on Stellar, not a
  ticked box
- **Vault export:** download every note in a workspace as a zip of markdown files, each the note's exact
  text, with a `doqtri-export.json` manifest of document ids and SHA-256 hashes

**Mindmap Studio**
- Themes (Monochrome, Neon Grid, Aurora, Blueprint, Paper…), fonts and layouts
- 3D view, PNG export, and focus mode that highlights and locks one branch

**Ship and prove**
- **Save & anchor:** one button registers or updates the note's hash on Stellar
- Link mindmap nodes to GitHub issues and pull requests; the PR's state suggests the node's status
- Version history with transaction receipts, and a public audit page per document
- **Verified on Stellar badge:** `/api/badge/<docId>` is a shields-style SVG for a README, showing the
  anchored version and how many nodes are Verified, read from the ledger like the audit page
- **Embeddable proof card:** `/embed/d/<docId>` (`?theme=light` for light) shows the latest version,
  planned vs shipped, the network and the anchoring transaction in any site's iframe; oEmbed at
  `/api/oembed` lets Notion and others unfurl it. **Share / Embed** on the audit page and in the ship
  panel copies the Markdown, HTML and link snippets, with a live preview
- **Plan vs shipped diff:** `/d/<docId>/diff?from=v2&to=v5` compares any two anchored versions:
  nodes added and status changes (with how many moved to Verified) from the ledger, each linked to
  its transaction, plus added, dropped, renamed and moved headings when both versions' text is known
  by hash (the owner's published headings, Doqtri's stored copy of the version, or a copy the viewer
  adds in the browser)
- **Auto-verify from GitHub:** connect a repository in Settings → GitHub and add its webhook. When a
  PR linked to a node is merged, the node moves to Built; once every check on its head commit is
  green, to Verified (never back). A workspace can let the Doqtri GitHub bot anchor these moves
  itself (it becomes an on-chain editor, revocable in one click), or confirm them in the ship panel
  with one signature. The audit page, diff and badge label the bot's statuses "auto-verified by
  GitHub", with the PR and its checks
- **Review sign-off:** invite reviewers by Stellar address or by email; each signs a write-once
  attestation on the DoqtriSignoff contract with Freighter or their passkey wallet. A version shows
  "waiting for sign-off (1/2)" until every reviewer signed; the audit page lists who signed with
  their transactions, and the badge, the embed card and the diff say "Signed off by N", all read
  from the chain
- **Snapshots of every anchored version:** each version's text is stored when it is anchored, and a
  past version's `.md` can be added from the ship panel's version history. A snapshot is used only
  after its SHA-256 is checked against that version's on-chain hash (in the visitor's browser when the
  owner publishes the text); a mismatch is shown and never used

**Accounts and wallets**
- **Email sign-up with passkey wallets:** a Stellar smart wallet unlocked by Face ID, fingerprint
  or PIN, with backup passkeys; anchoring fees are relayed through a fee forwarder
- **Wallet sign-in** with Freighter and other Stellar wallets: a signed one-time challenge, not just an address
- XLM balance in the status bar and a pre-flight fee check before any wallet prompt
- Phone layout with a bottom tab bar, in the Monochrome Glass design

## How verification works

You don't have to trust Doqtri's database to check a claim:

1. Doqtri hashes the note's content (SHA-256) and the owner signs a `register_document` or
   `update_document` call on the DoqtriRegistry contract. Each update increments the version.
2. Node status changes (`Planned → Building → Built → Verified`) are written with
   `set_node_status`, including the tool and artifact reference.
3. Anyone can open the public audit page at `/d/[docId]`. It rebuilds the version history from
   the ledger and checks that the current content hash matches the anchored one.
4. Every entry links to its transaction on Stellar Expert, so the check doesn't depend on Doqtri.
5. Any two versions can be compared at `/d/[docId]/diff`. Node statuses per version are rebuilt
   from the ledger; headings are only on-chain as part of the hash, so heading changes are shown
   only from text that hashes to the anchored value.
6. Doqtri stores the text of each anchored version, but a stored snapshot proves nothing on its
   own. Before one is used it is hashed and compared with the hash the ledger holds for that version
   ("verified against chain"); anything else is a "mismatch" and is never used. When the owner
   publishes the text, the visitor's browser does the hashing; when they publish only headings, the
   server checks it and sends the headings alone.

7. Review sign-offs are attestations on the DoqtriSignoff contract, signed by each reviewer's own
   wallet and write-once per version. Pages count them from the contract ("waiting for sign-off
   (1/2)", "Signed off by N"); Doqtri's invites only say who was asked.

8. A status set from GitHub is signed either by the owner (one-tap confirm) or by the Doqtri
   GitHub bot, a separate address the workspace made an editor on-chain. The ledger records the
   signer, so the audit page names the bot and links the PR and its checks. The editor role would let
   the bot do more than set statuses; Doqtri's server only ever has it call `set_node_status_as`,
   to Built or Verified, forward only, and never changes a note's hash.

What it proves: which version existed, when, and who signed it. It doesn't judge whether the
work itself is good.

## Architecture

```text
 Browser                                   Server (Next.js on Vercel)            Stellar (Soroban)
┌──────────────────────────┐   API    ┌──────────────────────────────┐        ┌────────────────────┐
│ Vault · editor · mindmap │────────► │ /api/* — notes, ingest (AI), │        │ DoqtriRegistry     │
│ Mindmap Studio · ship    │          │ GitHub links, audit reads    │        │  documents, nodes  │
│                          │          └──────────────┬───────────────┘        │  versions, events  │
│ Wallet signs the tx:     │                         │                        └─────────▲──────────┘
│  · Freighter / wallets   │──── signed transaction ─┼──────────────────────────────────┤
│  · passkey smart wallet ─┼──► relayer + FeeForwarder (fee-forwarder/) ───────────────┘
└──────────────────────────┘                         │
                                                     ▼
                                     Supabase: auth, documents (RLS), storage
 Public audit page /d/[docId]  ◄──── reads history straight from the ledger
```

## Deployed contracts

The live app at doqtri.xyz runs on **Stellar testnet**. The same contract is also deployed on
**mainnet**, where it was used for a 20-wallet production test; switching the app to mainnet is two
environment variables (see [Network selection](#network-selection)).

### Stellar Testnet (the live app)

| Field | Value |
| --- | --- |
| **Network** | Stellar Testnet |
| **Contract ID** | [`CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ`](https://lab.stellar.org/r/testnet/contract/CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ) |
| **Version** | Registry v2: one-call `anchor`, admin `upgrade` |
| **Admin** | `GCLICUN2GVFH477QNCG372S3J4CONBYNKWVYLX2OMEDUMDHMGOGD7GS4` (may upgrade the contract) |
| **WASM hash** | `9c89210042e558e39c29525cfd071a771fe2c3ea624da19b013a8e80bb741330` |
| **Previous registry** | [`CCB5DFZRFFDCIBV5H5KWO6UCVN4ZXIPUSXONMBA6HVF433SPO7YEWMSB`](https://lab.stellar.org/r/testnet/contract/CCB5DFZRFFDCIBV5H5KWO6UCVN4ZXIPUSXONMBA6HVF433SPO7YEWMSB), its documents copied with `scripts/migrate-registry.mjs` |

**Explorer links**

- [Open in Stellar Lab](https://lab.stellar.org/r/testnet/contract/CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ)
- [Deploy transaction (Expert)](https://stellar.expert/explorer/testnet/tx/5aaaf8202d21baebe6ea508a91d78cdd7e33cee87e636dd1ffc0132fdb610f2b)

### Template marketplace (testnet)

`TemplateMarket` (`market/`) sells community templates and splits each payment
between the creator, the parent template's creator and the treasury. Plan and
status: [004-template-marketplace.md](./doqtri/progress/004-template-marketplace.md).

| Field | Value |
| --- | --- |
| **Contract ID** | [`CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2`](https://lab.stellar.org/r/testnet/contract/CA6YPRXQ2IFGACBFLKWEFETGLZ2C5R7DG5TTBKTTP4AVYOF3HFOSBCC2) |
| **CLI alias** | `doqtri-market` |
| **Split** | creator 85% · parent creator 5% · treasury 10% |
| **Tokens** | XLM, USDC (Circle testnet) |

In the app: **Publish as template** in a note's Stellar proof panel, and one
**Templates** page (`/vault/templates`) with three tabs: **Starter** (Doqtri's
samples), **Community** (buy, use, tip, report a copy) and **Yours** (your
published templates and what they earned). Admins review copy reports at
`/admin/reports`. Deploying to another network: `market/deploy.sh` (see the
plan's phase 4 runbook).

### Reviewer sign-off (testnet)

`DoqtriSignoff` (`signoff/`) records reviewer attestations on anchored documents. Each deployment
is bound to one registry and has no admin or upgrade. Full record:
[signoff/DEPLOYMENTS.md](./signoff/DEPLOYMENTS.md).

| Field | Value |
| --- | --- |
| **Contract ID** | [`CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD`](https://stellar.expert/explorer/testnet/contract/CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD) |
| **Bound registry** | `CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ` |
| **Deployed** | 2026-12-03 |

In the app, with `NEXT_PUBLIC_SIGNOFF_CONTRACT_ID` set: **Request review** on anchored notes,
sign-offs on the audit page, and its calls in the public stats at `/api/stats`. Reviewers can be
invited by Stellar address or by the email of a Doqtri account with a passkey wallet; invites are
stored in Supabase (`signoff_invites`) and show in the reviewer's **Reviews** inbox (`/vault/reviews`).
Who reviews and who signed are always read from the contract, never from the invites.

### Stellar Mainnet

| Field | Value |
| --- | --- |
| **Network** | Stellar Public Network (mainnet) |
| **Contract ID** | [`CCP5KFIWLUNPV2G7ATBKFMIZF54JYRC343P5JCTARC4PRTGM23IU6ET4`](https://lab.stellar.org/r/mainnet/contract/CCP5KFIWLUNPV2G7ATBKFMIZF54JYRC343P5JCTARC4PRTGM23IU6ET4) |
| **WASM hash** | `6abac53e2306b09a13f6eb60649953305159ba293f8f97a2ab0720c6a26ad9af` |
| **Deployed** | 2026-07-30 |

**Explorer links**

- [Open in Stellar Lab](https://lab.stellar.org/r/mainnet/contract/CCP5KFIWLUNPV2G7ATBKFMIZF54JYRC343P5JCTARC4PRTGM23IU6ET4)
- [Contract on Stellar Expert](https://stellar.expert/explorer/public/contract/CCP5KFIWLUNPV2G7ATBKFMIZF54JYRC343P5JCTARC4PRTGM23IU6ET4)
- [WASM upload transaction](https://stellar.expert/explorer/public/tx/8977c7b74768fce80768116cfe3d7a4270519471b5d34ff113302c348de9b336)
- [Deploy transaction](https://stellar.expert/explorer/public/tx/9035158124d14a202347a990d9c3d1e63a844c35e64e2f46f3e3572ac801fbd2)

**What mainnet actually costs**

| Operation | Fee charged |
| --- | --- |
| WASM upload (one-time) | 8.0525 XLM |
| Deploy contract (one-time) | 0.0183 XLM |
| `register_document` | 0.055094 XLM |
| `set_node_status` | 0.048082 XLM |
| `update_document` | 0.000801 XLM |
| Full document lifecycle, per user | ~0.104 XLM |

The upload is expensive because the code entry's rent dominates it — about 17×
the testnet price, while a `register_document` write costs only ~1.5× testnet.
That rent expires: keep the code entry alive with
`stellar contract extend --wasm-hash <hash> --network mainnet --ledgers-to-extend <n>`.

## Contract interface

| Function | Auth | Description |
| --- | --- | --- |
| `register_document(owner, doc_id, content_hash)` | owner | Anchor a new document at version `1` |
| `update_document(doc_id, new_hash)` | owner | Anchor a new hash; returns incremented version |
| `set_node_status(doc_id, node_id, status, tool, artifact_ref)` | owner | Record node lifecycle |
| `get_document(doc_id)` | none | Read anchored document state |
| `get_node(doc_id, node_id)` | none | Read a node’s build record |

**Workspaces** (on this branch, not yet deployed). Several wallets write the same documents, each
signing for itself. The owner manages admins; admins and the owner manage editors. The revoker is one
contract-wide server key, set by the contract admin, that may only remove members (editors and admins),
so a member removed in the app loses chain access at once. A document put in a workspace becomes the
workspace owner's: its author then writes it as a member, and loses it when removed.

**Who owns a workspace document.** For a document with a `DocWorkspace` entry, owner-level authority
always comes from the workspace's *current* owner, read at call time; the stored `Document.owner` does
not count. That covers the original owner-only calls too (`update_document`, `set_node_status`,
`anchor`, `unassign_document`, moving it with `assign_document`). So a transfer moves every document in
the workspace at once without rewriting any record (D-18, D-28): `get_document` reports the current
owner straight away, and the stored record catches up the next time the document is written.
`unassign_document` stores the current owner, since a document in no workspace is owned by its stored
owner again. A former owner keeps no role; the new owner may `add_admin` them back.

| Function | Auth | Description |
| --- | --- | --- |
| `create_workspace(workspace_id, owner)` | owner | Create a workspace; ids are first come, first served, so check `get_workspace` after |
| `add_admin(workspace_id, owner, admin)` | workspace owner | Make a member (or anyone) an admin |
| `remove_admin(workspace_id, caller, admin)` | workspace owner or revoker | Remove an admin from the workspace; `false` if there was none |
| `add_editor(workspace_id, admin, editor)` | admin or owner | Add an editor; at most `MAX_MEMBERS` (100) members |
| `remove_editor(workspace_id, caller, editor)` | admin, owner or revoker | Remove an editor (never an admin); `false` if there was none |
| `transfer_workspace(workspace_id, owner, new_owner)` | owner **and** new owner | Hand the workspace and its documents on; a member who becomes owner leaves the member list |
| `admin_reassign_owner(workspace_id, new_owner)` | contract admin | Recovery when the owner can no longer sign (D-29, D-31); the new owner does not co-sign |
| `set_revoker(revoker)` | contract admin | Set or replace the revoke-only server key |
| `assign_document(doc_id, workspace_id)` | document owner, a member | Let the workspace's members write the document; hands it to the workspace owner |
| `unassign_document(doc_id)` | document owner | Take the document out of its workspace; `false` if it was in none |
| `update_document_as` / `set_node_status_as` / `anchor_as(signer, …)` | signer: doc owner or a member | The three write calls for any writer |
| `get_workspace`, `get_members`, `get_role`, `get_revoker`, `get_doc_workspace`, `is_editor` | none | Reads; `get_members` is the whole on-chain member list |

**Events.** `(doqtri, register | update | node)` events always carry the `doc_id` as their value; the
`*_as` calls add the signer as a third topic. Workspace events use their own first topic, `doqtri_ws`:
`ws_create`, `admin_add`, `admin_rm`, `edit_add`, `edit_rm` carry `(workspace_id, subject, caller)`;
`ws_xfer` (transfer) and `ws_recov` (contract-admin reassignment) carry `(workspace_id, new_owner,
previous_owner)`, and a no-op to the current owner emits nothing;
`assign` carries `(doc_id, workspace_id, new_owner)`, `unassign` `(doc_id, workspace_id)`, and
`revoker` the new revoker's address.

**Node statuses:** `Planned` · `Building` · `Built` · `Verified`

**Storage keys:** `DataKey::Doc(doc_id)` · `DataKey::Node(doc_id, node_id)` · `DataKey::Workspace(workspace_id)`
(owner and members) · `DataKey::DocWorkspace(doc_id)` · instance: `DataKey::Admin`, `DataKey::Revoker`  
**TTL:** threshold 30 days → extend to 90 days on every write (`1 day = 17280` ledgers)

## Quick start — app (`doqtri/frontend`)

Prerequisites: Node 20+ and a Supabase project. An OpenAI key is only needed for AI imports.

```bash
cd doqtri/frontend
cp .env.example .env.local   # fill in the Supabase block at minimum
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), sign up, and you land in the vault.

```bash
npm test          # unit tests (Vitest)
npm run lint
npm run build && npm run start
npm run test:e2e  # Playwright; needs real Supabase keys
```

| Variable | Needed for |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | **Required.** Auth, notes, storage |
| `OPENAI_API_KEY` (`OPENAI_MODEL`, `AI_DAILY_LIMIT`) | AI import and regenerate |
| `NEXT_PUBLIC_NETWORK_PASSPHRASE`, `NEXT_PUBLIC_CONTRACT_ID` (+ RPC / Horizon URLs) | Choosing the network; defaults to the testnet contract |
| `DOQTRI_RELAYER_SECRET`, `CHANNELS_API_KEY` | Passkey wallets: the relayer that submits email users' writes |
| `GITHUB_TOKEN` | GitHub links on mindmap nodes (higher API rate limit); also read by auto-verify |
| `GITHUB_WEBHOOK_SEED`, `GITHUB_APP_WEBHOOK_SECRET`, `DOQTRI_GITHUB_BOT_SECRET` | Auto-verify from GitHub: repo-webhook secrets, a GitHub App's secret, and the bot key that anchors for opted-in workspaces (see below) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Captcha on sign-up |
| `DOQTRI_ADMINS`, `CHAIN_*` limits | Admin pages and on-chain rate limits |

### GitHub auto-verify setup

1. Apply `doqtri/backend/migrations/20261206120000_github_auto_verify.sql`.
2. Set `GITHUB_WEBHOOK_SEED` (32+ random characters) and `GITHUB_TOKEN` (read-only; needed for
   private repos and GitHub's rate limit). Optionally `GITHUB_APP_WEBHOOK_SECRET` for a GitHub App,
   whose deliveries go to `/api/github/webhook` with no `?c=`.
3. For unattended anchoring, set `DOQTRI_GITHUB_BOT_SECRET` to a Stellar secret kept only in the
   server env. Fund its account on mainnet (testnet uses Friendbot). It needs the v3 registry
   (`NEXT_PUBLIC_REGISTRY_EDITORS=1`).
4. In the app, a workspace admin opens **Settings → GitHub** (account menu), connects `owner/name`,
   and adds the webhook on GitHub with the payload URL and secret shown there, content type JSON, and
   the events `pull_request`, `check_suite` and `status`.
5. Optionally **Turn on** auto-anchor: one signature adds the bot as an editor of the workspace
   on-chain; **Revoke the bot** removes it. Without it, moves wait in each note's ship panel under
   **From GitHub** for one signature. Personal workspaces always use that one-tap confirm.

The webhook verifies `X-Hub-Signature-256` in constant time, refuses other events, processes each
`X-GitHub-Delivery` once (a redelivery runs again only after an error), rate-limits per repository,
and reads every PR from GitHub's API before moving a node, so the payload alone can't move one.

### Network selection

The frontend defaults to **testnet**. Two env vars flip it to mainnet — every
other network value (RPC, Horizon, explorer URLs) derives from the passphrase in
`doqtri/frontend/lib/stellar/config.ts`:

```bash
NEXT_PUBLIC_NETWORK_PASSPHRASE="Public Global Stellar Network ; September 2015"
NEXT_PUBLIC_CONTRACT_ID=CCP5KFIWLUNPV2G7ATBKFMIZF54JYRC343P5JCTARC4PRTGM23IU6ET4
```

The passphrase must match that string exactly, spaces around the `;` included;
anything else is treated as testnet. Setting the mainnet passphrase without a
contract ID throws at startup rather than silently falling back to the testnet
contract.

`NEXT_PUBLIC_*` values are inlined at build time, so changing them in the Vercel
dashboard has no effect until a new build runs — redeploy after editing them.

**Deploy (Vercel):** set the Root Directory to `doqtri/frontend` and add the variables above.
Database migrations live in `doqtri/backend/migrations/`.

## Quick start — contract

Prerequisites:

- Rust stable + `rustup target add wasm32v1-none`
- [Stellar CLI](https://developers.stellar.org/docs/tools/cli)

```bash
# from repo root
cargo test -p doqtri-registry

cd contract
stellar contract build
```

WASM (workspace layout):

`target/wasm32v1-none/release/doqtri_registry.wasm`

### Deploy (testnet)

```bash
# one-time identity
stellar keys generate alice --network testnet --fund

stellar contract deploy \
  --wasm ../target/wasm32v1-none/release/doqtri_registry.wasm \
  --source alice \
  --network testnet \
  --alias doqtri
```

### Deploy (mainnet)

Same command against `--network mainnet`, with a funded real account — budget
~8.1 XLM for the WASM upload (see the [mainnet fee table](#stellar-mainnet)). Simulate first; a
simulation is free and needs no key:

```bash
stellar contract deploy \
  --wasm ../target/wasm32v1-none/release/doqtri_registry.wasm \
  --source-account <YOUR_KEY> \
  --network mainnet
```

### Invoke (live contract)

```bash
CONTRACT=CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ

stellar contract invoke \
  --id $CONTRACT --source alice --network testnet -- \
  register_document \
  --owner alice \
  --doc_id "doqtri-launch-plan" \
  --content_hash 0101010101010101010101010101010101010101010101010101010101010101

stellar contract invoke \
  --id $CONTRACT --source alice --network testnet -- \
  set_node_status \
  --doc_id "doqtri-launch-plan" \
  --node_id "node-weekly-report" \
  --status '"Built"' \
  --tool "n8n" \
  --artifact_ref "wf_8Xk2p"

stellar contract invoke \
  --id $CONTRACT --source alice --network testnet -- \
  get_document --doc_id "doqtri-launch-plan"
```

## Tech stack

| Layer | Package |
| --- | --- |
| Smart contracts | [soroban-sdk](https://crates.io/crates/soroban-sdk) `22`, Rust stable |
| Fee forwarder | OpenZeppelin `fee-forwarder-permissionless` pattern (`fee-forwarder/`) |
| CLI / deploy | [Stellar CLI](https://developers.stellar.org/docs/tools/cli) |
| Frontend | [Next.js](https://nextjs.org/) `16` + [React](https://react.dev/) `19`, Tailwind CSS `4` |
| Language | [TypeScript](https://www.typescriptlang.org/) |
| Chain client | [@stellar/stellar-sdk](https://www.npmjs.com/package/@stellar/stellar-sdk) `16` |
| Wallets | [@creit.tech/stellar-wallets-kit](https://www.npmjs.com/package/@creit.tech/stellar-wallets-kit) `2` (Freighter and others) + passkey smart wallets |
| Data and auth | [Supabase](https://supabase.com/) (Postgres + RLS, Auth, Storage) |
| Mindmaps | react-force-graph 2D / 3D |
| AI import | [OpenAI](https://www.npmjs.com/package/openai) |
| Testing | Vitest, Playwright, `cargo test` |
| Fonts | Plus Jakarta Sans · JetBrains Mono |

## Repository layout

```text
doqtri/                          # git repo root
├── doqtri/
│   ├── frontend/                # the app (Next.js vault, mindmaps, wallet, audit pages)
│   ├── backend/                 # Supabase migrations + AI prompts
│   ├── progress/                # feature plans (mindmap, passkey wallets, user-paid fees)
│   └── image/                   # brand assets
├── contract/                    # Soroban DoqtriRegistry
├── market/                      # Soroban TemplateMarket (template sales + royalties)
├── signoff/                     # Soroban DoqtriSignoff (reviewer attestations, reads the registry)
├── fee-forwarder/               # Soroban FeeForwarder for passkey-wallet fees
├── docs/                        # user testing, wallet integration, screenshots
├── .github/workflows/ci.yml
└── README.md
```

See also [`doqtri/README.md`](./doqtri/README.md) and [`doqtri/SPEC.md`](./doqtri/SPEC.md).

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs four jobs:

1. **Contract tests:** `cargo test -p doqtri-registry -p doqtri-market -p doqtri-signoff`
2. **Build WASM:** `stellar contract build` for the registry, market and signoff contracts, uploaded as artifacts
3. **App build + unit tests:** lint, Vitest and `next build`
4. **E2E (Playwright):** signs in and drives the vault against Supabase; runs on pushes to `main`

## Operations

### Storage renewal (TTL keeper)

Soroban storage archives when its TTL runs out, and an archived entry breaks
whatever reads it: the audit page, badges, embeds, sign-offs, passkey signing.
`.github/workflows/keeper.yml` runs [`keeper/`](keeper/README.md) every day at
04:17 UTC, and on demand from the Actions tab (dry run, extend or inspect).

- **Covers** DoqtriRegistry, DoqtriSignoff, TemplateMarket, FeeForwarder, the
  shared WebAuthn verifier and threshold policy (Doqtri wallets' entries only),
  every passkey wallet it finds, and the code each of them runs.
- **Extends** only entries with 30 days or less left, to 90 days, most urgent
  first. It never pays more than the per-run cap (`KEEPER_MAX_FEE_XLM`, default
  25 XLM) or, with the app's run log, the rolling 24-hour cap
  (`KEEPER_DAILY_CAP_XLM`). Reruns are safe; one run per network at a time.
- **Testnet by default.** Mainnet runs only with `KEEPER_MAINNET_ENABLED=true`
  and `KEEPER_NETWORKS` listing it.
- **Visible on `/admin/ops`:** last run, last result, nearest expiry, fees, and
  the recent runs (stored in `keeper_runs` via `/api/ops/keeper`). A run that
  leaves an entry within 14 days of expiry unextended, or finds one archived,
  fails the workflow.

Setup (secrets `KEEPER_SECRET_TESTNET` and `KEEPER_APP_TOKEN`, variable
`KEEPER_APP_URL`, the `keeper_runs` migration), failures and restores are in
the runbook: [doqtri/docs/runbooks/storage-keeper.md](doqtri/docs/runbooks/storage-keeper.md).

## User testing

| Round | Network | Testers | Transactions | Rating |
| --- | --- | -: | -: | -: |
| Product test | Testnet | 50 | 150 | 4.00 / 5 (survey) |
| Production test | Mainnet | 20 | 60 | — |

Every wallet, transaction and survey response is in **[docs/user-testing.md](./docs/user-testing.md)**,
and the original Freighter integration walkthrough is in
**[docs/stellar-wallet-integration.md](./docs/stellar-wallet-integration.md)**.
Raw responses: [onboarding survey](https://docs.google.com/spreadsheets/d/1szS0QGWCdsUu69XcxKGW3xFChVB3fri059fGxfEzCsA/edit?usp=sharing) ·
[mainnet feedback](https://docs.google.com/spreadsheets/d/1GUu0xxzByakSS_zG9otQRCnXqnVlt-cW_ytqngsmk5c/edit?usp=sharing).

## Roadmap

### Shipped since the first user tests

Every gap the 50 testnet testers reported is now closed:

- [x] Streaming imports with retries, a public audit page and ledger proof UI — [`b6783821`](https://github.com/armlynobinguar/doqtri/commit/b6783821)
- [x] Stable wallet sessions, XLM balance and a pre-flight funding check — [`cdd8efa8`](https://github.com/armlynobinguar/doqtri/commit/cdd8efa8)
- [x] Wallet sign-in requires a signature, not just an address — [`b7bcbfc5`](https://github.com/armlynobinguar/doqtri/commit/b7bcbfc5)
- [x] Documentation at `/docs` — [`0fd271d5`](https://github.com/armlynobinguar/doqtri/commit/0fd271d5)
- [x] Email sign-up alongside wallet sign-in — [`623e2186`](https://github.com/armlynobinguar/doqtri/commit/623e2186)
- [x] Passkey smart wallets for email accounts, with backup passkeys — [`e7454f7e`](https://github.com/armlynobinguar/doqtri/commit/e7454f7e), [`9133d8e0`](https://github.com/armlynobinguar/doqtri/commit/9133d8e0)
- [x] Mobile layout for phones and portrait tablets — [`c184b2ab`](https://github.com/armlynobinguar/doqtri/commit/c184b2ab)
- [x] GitHub issue and PR links on mindmap nodes — [`5286f090`](https://github.com/armlynobinguar/doqtri/commit/5286f090)
- [x] One Save & anchor button, plus rename and delete for notes — [`af40bec9`](https://github.com/armlynobinguar/doqtri/commit/af40bec9), [`00995ebe`](https://github.com/armlynobinguar/doqtri/commit/00995ebe), [`749f7291`](https://github.com/armlynobinguar/doqtri/commit/749f7291)
- [x] Mindmap Studio: themes, 3D view, PNG export, focus mode — [`fc600141`](https://github.com/armlynobinguar/doqtri/commit/fc600141)
- [x] Template gallery with 14 starter notes — [`4a7bad3f`](https://github.com/armlynobinguar/doqtri/commit/4a7bad3f)
- [x] A read-only demo vault anyone can open before signing up — [`34e91208`](https://github.com/armlynobinguar/doqtri/commit/34e91208)
- [x] Community template marketplace: publish, tips and paid templates on the TemplateMarket contract — [`7b875f75`](https://github.com/armlynobinguar/doqtri/commit/7b875f75)
- [x] Registry v2: Mark mindmap done anchors a document and all its node statuses in one signed transaction — [`e237b92c`](https://github.com/armlynobinguar/doqtri/commit/e237b92c)
- [x] Referral links unique to each user — [`f2a88514`](https://github.com/armlynobinguar/doqtri/commit/f2a88514)
- [x] A simpler profile page with one "needs attention" banner — [`540f5a47`](https://github.com/armlynobinguar/doqtri/commit/540f5a47)
- [x] Mindmap styles saved per user and synced across devices; every node shown by default — [`b30683e2`](https://github.com/armlynobinguar/doqtri/commit/b30683e2), [`476b18b4`](https://github.com/armlynobinguar/doqtri/commit/476b18b4)
- [x] A "Verified on Stellar" README badge and an embeddable proof card with oEmbed (DOQ-72)
- [x] Plan vs shipped diff between any two anchored versions, on the audit page (DOQ-73)
- [x] Snapshots of each anchored version, verified against their on-chain hash, so the diff compares
      headings for every version (DOQ-74)
- [x] Sign-off in the app: invites by address or email, a Reviews inbox, "waiting for sign-off (1/2)",
      and "Signed off by N" on the badge, embed card and diff, read from DoqtriSignoff (DOQ-75)
- [x] Auto-verify from GitHub: a signed webhook moves linked nodes to Built and Verified, anchored by
      an opt-in, revocable bot editor or confirmed with one tap (DOQ-76)
- [x] Undo for AI regenerate (DOQ-74, WP-4.9)
- [x] Vault export: every note in a workspace as a markdown zip

### Next

- [ ] Run the live app on mainnet, with fee estimates shown before every write

## License

[MIT](./LICENSE)
