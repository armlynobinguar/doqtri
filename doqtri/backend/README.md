# Backend

The backend is Supabase — there is no separate server. This directory holds the
version-controlled source of what lives in the remote project.

| | |
| --- | --- |
| Project | `Doqtri` |
| Postgres | 17 |

The project URL comes from the deployment's `NEXT_PUBLIC_SUPABASE_URL`.

## Layout

```
migrations/   SQL already applied to the remote project, in order
tests/        pgTAP tests for the migrations (run with pg_prove, see each file)
prompts/      The two AI prompts, mirrored from lib/openai.ts
```

`migrations/` mirrors the applied migrations one-to-one:

```
20260724220911_create_documents_with_rls.sql
20260724220920_create_private_uploads_bucket.sql
20260725000000_add_document_mindmap.sql
20260928000000_create_ingests.sql
20260928000100_create_wallet_accounts.sql
20260928000200_add_documents_publish_headings.sql
20261002000000_create_ai_usage.sql        # NOT yet applied: apply before deploying
20261006000000_create_node_links.sql      # NOT yet applied: apply before deploying
20261007000000_backfill_wallet_accounts.sql  # NOT recorded: confirm on the remote before deploying
20261008000000_create_passkey_wallets.sql  # NOT recorded: confirm on the remote before deploying
20261009000000_create_promo_submissions.sql
20261009000100_add_promo_submission_status.sql
20261013000000_create_market.sql          # NOT recorded: confirm on the remote before deploying
20261014000000_market_reports_and_cuts.sql  # NOT recorded: confirm on the remote before deploying
20261018000000_create_referrals.sql
20261019000000_chain_writes_anchor.sql    # NOT yet applied: apply before deploying
20261021000000_create_mindmap_styles.sql
20261024000000_add_promo_submission_rating.sql
20261024120000_create_workspaces.sql      # NOT yet applied: dry-run on a branch first
20261024130000_workspace_document_ownership.sql  # NOT yet applied (WP-1.2)
20261024140000_chain_writes_editor_calls.sql     # NOT yet applied (WP-1.4)
20261024150000_doc_locks.sql              # NOT yet applied: dry-run on a branch first
20261024150500_workspace_members_management.sql  # NOT yet applied (WP-1.5)
20261024160000_workspace_member_removals.sql  # NOT yet applied (WP-1.8)
20261025090000_chain_jobs_scheduler.sql   # NOT yet applied (WP-1.9)
20261025100000_integration_connections.sql    # NOT yet applied (WP-2.3)
20261025110000_qdit_linking.sql               # NOT yet applied (WP-2.5)
20261025120000_qdit_webhook_events.sql        # NOT yet applied (WP-2.8)
20261025130000_chain_jobs_claim_token.sql     # NOT yet applied (WP-1.10)
20261025131000_qdit_milestone_approvals.sql  # NOT recorded: confirm on the remote before deploying
20261025140000_integration_connections_previous_account.sql  # NOT yet applied (WP-2.11)
20261026100000_account_deletion_anonymises.sql    # NOT yet applied (WP-1.11)
20261026100001_signer_removals_owner_handover.sql # NOT yet applied (WP-1.11)
20261026110000_qdit_approval_incomplete_scans.sql # NOT yet applied (WP-2.13)
20261026120000_account_deletion_market_templates.sql # NOT yet applied (WP-1.12)
20261026120001_qdit_approval_incomplete_first_at.sql # NOT yet applied (WP-1.12)
20261101100000_relay_channels.sql         # NOT recorded (WP-4.1, DOQ-3): confirm on the remote before deploying
20261101110000_chain_writes_status.sql    # NOT recorded (WP-4.1, DOQ-5): confirm on the remote before deploying
20261101120000_wallet_topups.sql          # NOT recorded (WP-4.1, DOQ-6): confirm on the remote before deploying
20261103100000_ops_snapshot.sql           # applied 2026-11-03 as `ops_snapshot` (WP-4.3, DOQ-14)
20261107100000_referral_eligibility.sql   # applied 2026-11-10 as `referral_eligibility` (WP-4.6, DOQ-23)
20261107110000_referral_dashboard.sql     # applied 2026-11-10 as `referral_dashboard` (WP-4.6, DOQ-24)
20261107120000_referral_payout_profiles.sql  # applied 2026-11-10 as `referral_payout_profiles` (WP-4.6, DOQ-25)
20261107130000_referral_payouts.sql          # applied 2026-11-10 as `referral_payouts` (WP-4.6, DOQ-26)
20261107140000_referral_testimonials.sql     # applied 2026-11-10 as `referral_testimonials` (WP-4.6, DOQ-28)
20261109100000_rename_document.sql        # applied 2026-11-10 as `rename_document` (WP-1.7, DOQ-35)
20261110100000_documents_created_at.sql   # applied by 2026-12-03 as `documents_created_at` (WP-4.7, DOQ-39)
20261112100000_mindmap_shares.sql         # applied by 2026-12-03 as `mindmap_shares` (WP-4.7, DOQ-53)
20261112200000_mindmap_share_expiry.sql   # applied by 2026-12-03 as `mindmap_share_expiry` (WP-4.7, DOQ-54); its backfill (see the file's end) is not recorded here
20261203100000_web_auth_nonces.sql        # applied 2026-12-03 as `web_auth_nonces` (WP-4.8, DOQ-65)
20261203130000_chain_events_indexer.sql    # applied 2026-12-03 as `chain_events_indexer` (WP-4.8, DOQ-63)
20261206100000_document_snapshots.sql      # applied 2026-12-07 as `document_snapshots` (WP-4.8, DOQ-74)
20261206110000_signoff_invites.sql         # applied 2026-12-07 as `signoff_invites` (WP-4.8, DOQ-75)
20261206120000_github_auto_verify.sql      # applied 2026-12-07 as `github_auto_verify` (WP-4.8, DOQ-76)
20261210100000_keeper_runs.sql             # NOT yet applied (WP-4.8, DOQ-77): apply before the keeper reports to the app
20261217100000_note_comments.sql           # NOT yet applied (WP-1.7): apply before deploying; until then the Comments section says it could not load
20261217110000_node_plans.sql              # NOT yet applied (WP-1.7): apply after note_comments, before deploying; until then Owners & dates says it could not load
```

Files marked "NOT recorded" were added without updating this list, so whether they are
on the remote is unknown: check each by name on the remote and replace the marker with
its real state. `20261101110000_chain_writes_status.sql` matters most: the relay
(`app/api/chain/relay/route.ts`) writes `chain_writes.status` on every paid write,
with or without `RELAY_POOL`, so every passkey write fails to index while that column
is missing.

The remote records its own version stamps (e.g. `20260929114657` for
`create_ingests`); match on the name, not the number.

These were applied through the Supabase MCP server, so the remote project is
already in this state, except those marked "NOT yet applied". The workspace
migrations (`20261024120000` through `20261025090000`) go out together with
the on-chain editors rollout, in the same release window as the
`staging` merge into `main` and never ahead of it (`main`'s code
cannot create or save notes on them): follow
[docs/runbooks/registry-editors-rollout.md](../docs/runbooks/registry-editors-rollout.md),
which covers the branch dry-run, the registry v3 upgrade, the revoker key,
the scheduler's Vault secrets and the `NEXT_PUBLIC_REGISTRY_EDITORS` flag. The files exist so the schema is reviewable in git and
replayable into a fresh project.

## Data model

`public.documents` holds the notes, with RLS restricting every operation to
`auth.uid() = user_id`. `publish_headings` (default `false`) is the owner's
opt-in for showing heading labels on the public `/d/[docId]` audit page.

Two supporting tables:

- `public.ingests` — one row per upload attempt, pointing at the archived
  original in `uploads`, so failed imports can be retried. Owners can read and
  delete their rows; only `/api/ingest` writes them.
- `public.wallet_accounts` — Stellar address → auth user, used by
  `/api/auth/wallet`. RLS on with no policies: service role only, which the
  advisor reports as `rls_enabled_no_policy` by design.
- `public.ai_usage` — one row per accepted AI request, written only through
  `consume_ai_quota()` (service role; execute is revoked from `anon` and
  `authenticated`). It enforces the per-user `AI_DAILY_LIMIT` atomically under a
  per-user advisory lock. Owners can read their own rows.
- `public.node_links` — mindmap node → GitHub issue or PR (one per node), read
  by `/api/github/status` to suggest the next node status. Owners select,
  insert and delete their own rows, and can only link their own documents.
  Nothing in it touches the chain; the owner signs any status change.
- `public.promo_submissions` — one mindmap-showcase entry per user (1-4
  screenshot paths in the private `promo-submissions` bucket, plus an optional
  caption and contact). Written only by `/api/promo/submissions` with the
  service role; owners can read their own row. `status` (pending, shortlisted,
  winner, rejected) is set from `/admin/promo` and resets on resubmission.
- `public.referral_codes` / `public.referrals` — each user's referral code
  (created on first visit to the profile page by `referral_code_for()`) and
  who referred whom (one referrer per account) and how: `source` is `link`
  (`/r/<code>`), `qr` (the profile's QR code, `/r/<code>?via=qr`) or `code`
  (typed into the sign-up form, checked by `/api/referrals/code`). Each stores
  the code in a signed cookie; after sign-up the vault calls
  `/api/referrals/claim`, which records it through `claim_referral()` only for
  an account created after the code was seen, never for the user's own code.
  Both functions are service role only. Owners can read their own code. The
  referrals table is never readable by clients: the profile page shows counts,
  total and by source, and admins see it in full at `/admin/referrals`. Referred
  users reach their referrer only masked, through `GET /api/referrals`
  (DOQ-24, D-111), which reads them through `referral_dashboard()`, service role
  only.
- `public.referral_chain_activity`, `public.referral_rewards`,
  `public.referral_reward_limits`, `public.referral_activity_sync` — what a
  referral has earned (WP-4.6, DOQ-23). RLS on with no policies, every privilege
  revoked from `anon` and `authenticated`, and every function service role only.
  `referral_chain_activity` holds one row per `(network, tx_hash)`: each
  referred user's successful calls to a Doqtri contract since their referral,
  stored because testnet resets. The relay records passkey wallets' confirmed
  writes, and each `/api/chain/jobs` run reads wallet logins' from Horizon and
  sweeps confirmed `chain_writes` (`lib/referral-activity.ts`).
  `referral_rewards` holds one row per qualified referral, `eligible`,
  `over_limit`, `paid` or `void`; eligibility never reverses. Both users are
  `on delete set null`: a deleted referred user's reward stays, and a deleted
  referrer's unpaid rewards are voided while paid ones stay. A wallet earns once
  per network, even after the account is deleted (a second account's row is void
  with `duplicate_wallet`). `referral_reward_limits` holds a referrer's limit
  where an admin changed the default; when a place opens, the oldest over-limit
  reward moves up, under a per-referrer advisory lock.
  `referral_activity_sync` only orders the sync fairly. The threshold, reward and
  default limit live in `lib/referral-program.ts` and reach SQL as arguments.
- `public.mindmap_styles` — each user's mindmap studio style, one row per map
  (`global`, or `doc:<id>` with a cascading `document_id`), so a look follows
  the user across devices. The browser upserts its own rows under RLS a moment
  after the last change; edits the server has not confirmed yet are parked in
  localStorage and resent on the next visit. `updated_at` is set by a trigger
  and acts as the row's version. The demo vault's styles stay in the browser.

- `public.mindmap_shares` — public read-only mindmap links (WP-4.7, DOQ-53).
  Each "Send to qdit hackathon" stores the global mindmap exactly as sent and
  the sender's `global` style under a new random token (192 bits, base64url),
  and the snapshot carries `mindmap_url` (`<site>/m/<token>`). Only the send
  route writes rows (service role, after its admin check); workspace admins
  and owners read their workspace's rows and revoke them (`revoked_at` only,
  one-way, stamped by a trigger). Anon has no table access: `/m/<token>` reads
  through `mindmap_share(token)` (labels, kinds, depths, links and style,
  never `doc_ids`) and proxy.ts through `mindmap_share_live(token)`, both
  security definer and answering nothing for a revoked link. A push qdit
  refused revokes its link; one that got no answer keeps it (DOQ-54).
  DOQ-54 adds `hackathon_slug` and `expires_at`: a link expires 24 hours after
  its hackathon's grades are released, which qdit reports with the
  `hackathon.released` webhook (`record_qdit_hackathon_release`, kept per
  hackathon in `qdit_hackathon_releases`). An expired link reads as revoked
  everywhere, and the expiry only ever moves earlier. qdit asks whether links
  are live through `POST /api/mindmap-links/status` (`mindmap_share_statuses`,
  rate-limited by `consume_rate_limit` over `rate_limit_hits`). Links sent
  before DOQ-54 have no hackathon until `backfill_mindmap_share_hackathons` is
  run with qdit's snapshot ids.

- `public.workspaces` / `public.workspace_members` — team workspaces and who
  is in them, as viewer, editor, admin or owner. Every account has one
  personal workspace (`is_personal`) that it owns: existing accounts through
  the migration's backfill, new ones through the `on_auth_user_created_workspace`
  trigger on `auth.users`. Members read their workspaces and rosters; owners
  manage members, admins manage everyone but owners, anyone may leave, and a
  trigger keeps at least one owner per workspace and keeps each personal
  workspace's creator as its owner. Any user may create a team workspace
  through the `create_workspace(name, slug)` RPC and becomes its owner; there
  is no direct insert. Members are still added without their consent, so
  WP-1.5 must replace that with an invite the invitee accepts. Documents do
  not belong to workspaces yet;
  WP-1.2 adds `documents.workspace_id` and moves the policies over to
  `is_workspace_member()`.
- `public.workspace_invites`, `public.workspace_transfers`,
  `public.workspace_chain_jobs` — invites the invitee accepts (by wallet
  address, or by confirmed email once switched on), ownership transfers the
  new owner accepts, and the work the server owes the chain after a
  membership change (revocations by the revoke-only key, D-16, and D-31
  handovers). Written only through their RPCs and the service role. The
  queue is worked at once by the app, every minute by the `doqtri-chain-jobs`
  pg_cron job and daily by Vercel Cron
  (`20261025090000_chain_jobs_scheduler.sql`, which says how to store its
  Vault secrets); `chain_jobs_scheduler_health()` reports whether the
  minutely job can run. Each claim stamps a job with a `claim_token`, which
  re-pointing a handover or queueing a removal onto an open revocation
  clears (keeping the claim's two-minute lease, as its call may still be in
  flight), and the server records an outcome only while the job still holds
  its token, releasing it as it does
  (`20261025130000_chain_jobs_claim_token.sql`), so a handover re-pointed
  mid-call stays open for the new heir and a member removed while their
  demotion is in flight is still revoked. A job records when it was done
  (`done_at`). Deleting an account queues revocations for every
  role its wallets hold, deletes the invites to and from it, and then lets
  its wallet records cascade (D-50, D-51). It anonymises the account and
  keeps the content (D-63, `20261026100000_account_deletion_anonymises.sql`,
  which replaced D-51's refusals of anchored notes and templates and D-39's
  of other people's notes): the account row (email, profile metadata,
  sessions), its wallet records, qdit connection and tokens, invites, locks
  and other per-user rows go; every note it wrote stays, author-less; its
  personal workspace stays, renamed "Former user", with no owner and its
  other members still in it, whenever it holds a note or another member
  (an empty one is deleted); the imports behind kept notes stay with them;
  its free community templates stay listed and its purchases valid, credited
  to their wallets (`creator_id`, `buyer_id` set null); its paid templates are
  hidden from the gallery (the admin hide; the contract listing stays, and
  buyers still copy what they bought) and its drafts never confirmed on chain
  (`pending`) are deleted (D-89,
  `20261026120000_account_deletion_market_templates.sql`). The app shows "Former
  user" where it would name the account (`lib/former-user.ts`). It still
  refuses the last owner of a team workspace with no admin (D-31). SQL does
  not remove the account's uploads in Storage or its grant in qdit, and a
  soft delete runs none of this: see the known limits in
  `docs/runbooks/registry-editors-rollout.md` (D-90, D-91).
- `public.workspace_member_removals` — when each member lost the right to
  sign in a workspace (removed, left, account deleted, or demoted to viewer),
  with the wallet addresses they had then, and when they got it back. Written
  only by triggers; RLS on with no policies. The public audit page reads it
  through `signer_removals_for_document()` (service role) to flag history
  entries signed after the signer was removed (WP-1.8, risk R-05); with each
  removal it returns when that wallet's revocation was done (`revoked_at`),
  so the page reads a removed member's feed until the chain stopped
  accepting them (WP-1.10). An owner is never revoked: their removal (the
  last owner of a team workspace deleting their account) takes the time the
  workspace's `reassign_owner` handover was done
  (`20261026100001_signer_removals_owner_handover.sql`).

- `public.doc_locks` — who is editing a document (D-17). One editor holds a
  document's lock at a time, from one edit session (one open tab: every call
  names it, so a user's second tab is read-only and cannot release the
  first's); it frees after ten minutes without a heartbeat, and an admin or
  owner may take it over (anyone may take over their own lock from another
  tab). Written only by `take_doc_lock()`, `release_doc_lock()`,
  `save_document()` and `rename_document()`; workspace members read who holds it, and only editors
  and above are told the holder's name. `documents.version` counts saves,
  and the browser saves text only through
  `save_document(id, markdown, base_version, session)`, which refuses a
  caller without the lock in that session (`DQLCK`) or with a stale version
  (`DQVER`). A rename goes through
  `rename_document(id, title, markdown, base_version, session)` (DOQ-35),
  refused while another user holds the lock. The app calls it with no text
  (D-121): the title lives in `documents.title` alone, and a rename never
  rewrites the note's text. (The function can still write a changed
  `# <title>` heading with the title, unless the lock is held from another
  session; nothing uses that any more.) A plain client UPDATE of `markdown`
  is refused. Removing or
  demoting a member drops their locks. A tab that closes or reloads releases
  its lock with a keepalive request; when that request never arrives, the old
  session's lock stays live, and a reloaded tab shows the note as being
  edited elsewhere (read-only) until that lock times out, up to ten minutes,
  or the user clicks "Edit here", which any editor may.

- `public.integration_connections` — a user's OAuth connection to their qdit
  account (WP-2.3, D-02): one row per user and provider, with the qdit user id,
  the granted scopes and the access and refresh tokens as AES-256-GCM
  ciphertext (encrypted by the app with `INTEGRATION_TOKEN_KEY`). Service role
  only: RLS on with no policies, and no privileges for anon or authenticated.
  The browser reads its own connection's status, never a token, through
  `my_integration_connections()`. `generation` goes up on every token write,
  so concurrent refreshes on different server instances cannot overwrite each
  other's rotated refresh token. A key rotation keeps the old key in
  `INTEGRATION_TOKEN_KEY_PREVIOUS` until refreshes have resealed the tokens
  (D-67): keep it for at least qdit's refresh-token lifetime (D-81), since an
  idle connection is resealed only on its next refresh. A wrong or swapped
  `INTEGRATION_TOKEN_KEY` deletes each user's stored tokens on their next
  qdit request (the row turns `needs_reconnect` and its ciphertext is
  cleared), and putting the old env back does not bring them back, so set
  `INTEGRATION_TOKEN_KEY_PREVIOUS` in the same deploy that changes the key
  (the runbook below has the steps). A reconnect to another qdit account is allowed and the row keeps
  the replaced one in `previous_subject`/`previous_account_label`, so the
  profile can say "Now connected as X (was Y)" (D-66).
  Disconnect is best effort on qdit's side (D-65): doqtri always drops its
  tokens, but the grant in qdit is revoked only where qdit's OAuth server
  advertises a revocation endpoint, so users may still need to revoke Doqtri
  under Authorized apps in qdit.

- `public.doc_project_links` — the qdit project a note is linked to (WP-2.5,
  D-09: one per note), with qdit's name, slug and link id cached. Viewers of
  the note's workspace read it; only the integration routes write it, with
  the service role, after checking the caller is an admin (D-10) and with
  what qdit answered. `node_links` gained a `provider` (`github`, the default
  for every existing row, or `qdit`) and the qdit milestone's ids; editors
  still write GitHub rows from the browser, and qdit rows are written by the
  routes only. Each save remaps moved headings through
  `apply_node_link_remap()` (R-03), and `qdit_state` says whether qdit has
  been told yet. A note linked to a project cannot be deleted, by any path,
  until an admin unlinks it: qdit would keep links to it that nothing could
  remove. Its author's account deletion keeps it, link and all (D-63). If qdit no longer shows
  the project, the admin can confirm forgetting the link in doqtri only
  (D-68; qdit may keep its doc link, milestone links and title locks, which
  are logged, and relinking that note to another project stays blocked until
  qdit cleans up). Known limit: with the integration turned off, a
  qdit-linked note can only be deleted after SQL on the database removes its
  `doc_project_links` row.

- `public.qdit_webhook_events` and `public.qdit_milestone_states` — qdit's
  status webhook and what doqtri made of it (WP-2.8). Events are kept by id
  for 30 days so a retried delivery is not acted on twice (R-09); service role
  only. A milestone's state holds qdit's last word (a preview) and the last
  read of its record on qdit's `milestone_proof` contract (D-04), which is
  what the ship panel suggests a status from (D-19). Viewers of a note that
  links the milestone read it; `record_qdit_milestone_state()` writes it,
  keeping the newest event and the newest ledger whatever order they arrive
  in (D-25), and unlinking forgets it. `doc_project_links` gained the
  project's chain, so the webhook knows which contract to read.

- `public.qdit_milestone_approvals`, `public.qdit_milestone_approval_misses`
  and `public.qdit_milestone_approval_incomplete_scans` — the transactions
  that approved qdit milestones, found in Stellar RPC's event window for the
  public receipts (WP-3.1), and when a lookup found nothing (a miss, which
  starts the 8-day give-up clock) or ran out of its page budget (an
  incomplete scan, which only throttles the next lookup to one an hour,
  WP-2.13). Service role only; an approval found is never changed.
- `public.document_snapshots` — the text of each anchored version, keyed by
  document and version (WP-4.8, DOQ-74), for the plan vs shipped diff. A
  check constraint makes each row's `content_hash` the SHA-256 of its own
  text, and rows are write-once (no update policy or grant). It is a cache,
  not evidence: every reader hashes a snapshot again and compares it with the
  hash the ledger holds for that version, and never uses a mismatch. Members
  of the note's workspace read it; editors insert (through
  `/api/notes/<id>/snapshots`, which stores only a version the ledger
  confirms). Everyone else reads it only when an admin turned on the note's
  `publish_snapshots` (`documents_publish_snapshots_guard`). With only
  `publish_headings` on, public pages get headings the server checked, never
  the text. Tests: `tests/document_snapshots.test.sql`.
- `public.signoff_invites` — who an admin asked to review a note (WP-4.8,
  DOQ-75): the reviewer's Stellar address, the email when invited by email,
  and the Doqtri account behind it, for the reviewer's Reviews inbox. One live
  invite per note and address. Only `/api/signoff/invites` writes it (service
  role, after the invite rules); members of the note's workspace and the
  invitee read it. It never counts as a sign-off: reviewers and attestations
  are read from DoqtriSignoff. `signoff_wallet_for_email()` (a confirmed
  account's passkey wallet on a network) and `signoff_user_for_address()` are
  service role only, so emails can't be probed; the route also rate-limits
  email invites per inviter. Tests: `tests/signoff_invites.test.sql`.
- `public.github_repo_connections`, `public.github_webhook_deliveries`,
  `public.github_pending_anchors` — GitHub auto-verify (WP-4.8, DOQ-76): the
  repos a workspace connected (a repo webhook's secret is derived from
  `GITHUB_WEBHOOK_SEED` and the connection id, so none is stored), every
  accepted delivery keyed by `X-GitHub-Delivery` (processed once; the
  "recent deliveries" log), and node moves queued for the owner's one-tap
  confirm when the workspace hasn't made the Doqtri bot an on-chain editor.
  Service role writes only (the webhook and its routes); workspace members
  read them. Pending moves are only ever Built or Verified, and are resolved
  only once the ledger shows them. Tests: `tests/github_auto_verify.test.sql`.
- `public.keeper_runs` — the storage keeper's run log (WP-4.8, DOQ-77): one row
  per scheduled or manual keeper run, posted by the workflow to
  `/api/ops/keeper`. Counts, per-type ledgers left, fees and cap, alerts,
  failures and transaction hashes; all public on the ledger.
  `keeper_spent_24h(network)` sums the real runs' fees of the last 24 hours
  for the keeper's daily cap. Service role only (insert and read, never
  update). Tests: `tests/keeper_runs.test.sql`.
- `public.comment_threads`, `public.note_comments`, `public.comment_mentions` —
  comments on a note or a heading (WP-1.7). Members of the note's workspace
  read and comment, viewers included; clients write only through
  `add_comment()`, `edit_comment()`, `delete_comment()`,
  `set_thread_resolved()` and `mark_mentions_read()`, which check the caller.
  A mention is stored as `@{<user id>}` and read out of the text by the
  database, so it can only name a current member, and a deleted account leaves
  no email behind. `my_mentions()` and `unread_mentions()` are the caller's
  inbox. Saves move threads with their headings through
  `remap_comment_threads()` (service role, `lib/node-anchor-save.ts`). Tests:
  `tests/note_comments.test.sql`.
- `public.node_plans` — who owns a heading (or the note, `root`) and when it
  is due (WP-1.7), one row per node. Members of the note's workspace read;
  editors write, only through `set_node_plan()`, which also checks that an
  owner is a member. Whether the work is done isn't stored: the app reads it
  from the ledger (`lib/plans/progress.ts`). Because the ledger keeps statuses
  by positional node id, `remap_node_plans()` (service role, on each save)
  records in `trail` which ids a heading had and when, so a status signed for
  another heading is never taken for this one's. Tests:
  `tests/node_plans.test.sql`.

The notes table itself is still the only live content store (snapshots hold past anchored versions). There are deliberately **no** graph tables: nodes and
edges are parsed from `markdown` at render time by `lib/wikilinks.ts`, so the
graph cannot drift from the text.

## Trust boundary

- The **browser** uses the anon key and is always subject to RLS. It reads the
  vault directly, scoped by the policies. Note text is saved through
  `/api/notes/[id]` (PUT), which calls `save_document()` as the user, so the
  edit lock and version are checked in the database.
- The **API routes** (`/api/ingest`, `/api/regenerate`) use the service role,
  which bypasses RLS. They therefore resolve the user from the verified session
  first and scope every statement by that `user_id`. A `user_id` from a request
  body is never trusted.

## Auth configuration

Email + password.

### Intended v1 setting: confirmations off

v1 is meant to run with **Confirm email disabled**, so sign-up returns a session
immediately and the app needs no email delivery at all.

> **This is a manual step.** Turn it off at *Authentication → Providers → Email →
> Confirm email*. The MCP server exposes no auth-config tool, so it cannot be
> applied from an agent session. Until it is off, sign-up creates a user with no
> session and the confirmation mail never arrives (the built-in quota is spent),
> which strands the account.

The trade-offs, stated plainly:

- Unverified addresses can register. Anyone can sign up as
  `someone-elses@address` without proving they own it.
- Workspace invites by email stay off. An invite can wait for an address
  nobody has signed up with, and with confirmations off Supabase marks a new
  account's email confirmed at signup, so whoever registered
  `colleague@corp.com` first would take an invite sent there, at its role
  (admin, even). While `public.invite_settings.email_invites` is false (as the
  WP-1.5 migration ships it), the database refuses email invites and delivers
  none, and the members screen asks for a wallet address. Members who only
  have an email cannot be invited until a wallet is set up or the switch is on.
- There is no password reset, because that also sends mail.

That is acceptable while the vault is private and single-user. It is **not**
acceptable once real users exist — at that point turn confirmations back on and
follow the runbook below.

Note that Supabase's built-in email service cannot substitute here. Its own docs
say it will "send messages only to pre-authorized addresses", carries no
delivery SLA, and "is not meant for production use". This project's built-in
quota is already exhausted (`over_email_send_rate_limit`).

### Runbook: turning confirmations back on with Resend

App code needs no changes. `components/auth/login-form.tsx` already handles a
sign-up that returns a user but no session, showing a "check your inbox" toast.

1. **Verify a domain in Resend.** Required — Resend will not send to arbitrary
   recipients otherwise. Add the SPF and DKIM TXT records it generates to your
   DNS provider. Verification fails if it does not complete within 72 hours.
2. **Create a Resend API key.**
3. **Configure Supabase SMTP** under *Authentication → Emails → SMTP Settings*:

   | Field | Value |
   | --- | --- |
   | Host | `smtp.resend.com` |
   | Port | `587` (STARTTLS; 465 and 2465 are implicit SSL) |
   | Username | `resend` |
   | Password | the Resend API key |
   | Sender | an address on the verified domain, e.g. `noreply@yourdomain` |

4. **Raise the rate limit.** This is the step that gets missed: enabling custom
   SMTP imposes a fresh limit of **30 messages per hour** to protect the
   sender's reputation. Adjust it under *Authentication → Rate Limits*.
5. **Re-enable Confirm email**, then sign up with a real address and confirm
   the mail arrives.
6. **Then switch email invites on** (D-49), in the SQL editor, and not before:

   ```sql
   update public.invite_settings set email_invites = true;
   ```

   Turning confirmations off again later means setting it back to `false`
   first; open email invites are then held back until it is on again.

Equivalent Management API call, if you would rather script it than click
(requires a personal access token with account-wide scope):

```
PATCH https://api.supabase.com/v1/projects/{ref}/config/auth
{
  "external_email_enabled": true,
  "mailer_autoconfirm": false,
  "smtp_host": "smtp.resend.com",
  "smtp_port": 587,
  "smtp_user": "resend",
  "smtp_pass": "<resend-api-key>",
  "smtp_admin_email": "noreply@yourdomain",
  "smtp_sender_name": "Mindmap"
}
```

The MCP server exposes no auth-config tool, so this cannot be applied from an
agent session without that token.

### Test users

Tests do not depend on email delivery in either configuration. `e2e/` signs in
as a pre-existing user, and users are created via the Admin API
(`POST /auth/v1/admin/users` with `email_confirm: true`), which bypasses
confirmation by design. Keep it that way — an e2e suite that waits on real mail
is a flaky suite.

## qdit integration operations

### Runbook: rotating `INTEGRATION_TOKEN_KEY` (D-67, D-81)

The stored qdit tokens are sealed with `INTEGRATION_TOKEN_KEY`. A connected
row whose tokens open under neither the current nor the previous key is
treated as broken: on that user's next qdit request it is marked
`needs_reconnect` and its ciphertext is cleared. That cannot be undone, so a
wrong key, a key set without the previous one, or the two values swapped
deletes every user's tokens one request at a time, and restoring the old env
afterwards does not bring them back. To rotate:

1. Generate the new key (`openssl rand -base64 32`).
2. In **one** deploy, set `INTEGRATION_TOKEN_KEY` to the new key and
   `INTEGRATION_TOKEN_KEY_PREVIOUS` to the key it replaces. Check the two are
   not swapped before deploying.
3. Keep `INTEGRATION_TOKEN_KEY_PREVIOUS` for at least qdit's refresh-token
   lifetime (its Supabase session time-box or inactivity timeout). Each
   connection is resealed under the new key on its next refresh, so an idle
   one still needs the previous key until then; once it is removed, a
   connection still sealed under it needs a reconnect. If qdit sets neither,
   its refresh tokens do not expire and there is no finite period: keep the
   previous key until every row has been resealed, or accept that
   connections unused since the rotation will need a reconnect (contract
   section 1, D-81).
4. Then remove `INTEGRATION_TOKEN_KEY_PREVIOUS` in a later deploy.

An invalid value in either variable turns the integration off rather than
deleting anything.

### A spike of `needs_reconnect`

One user turning `needs_reconnect` is that user: they revoked Doqtri in qdit,
or their grant expired. Many at once is not users. Look first at:

- **This deploy's `INTEGRATION_TOKEN_KEY`** (above), if it just changed.
- **qdit's auth configuration**, with the keys unchanged: its OAuth server's
  JWKS, issuer or signing algorithm, or its token settings. Doqtri marks a
  connection `needs_reconnect` when qdit refuses a token it has just
  refreshed with a second `401`, or refuses the refresh token itself
  (`invalid_grant`), so if qdit's API stops accepting the tokens its own
  OAuth server issues, or a shortened session limit expires every grant,
  every active user is marked in turn. Fix it on qdit's side; users then
  have to reconnect, since their tokens were dropped. (A refused client id
  or secret is different: requests fail as not configured and no
  connection is marked.)

```sql
-- How many connections turned needs_reconnect in the last hour.
select count(*) from public.integration_connections
 where provider = 'qdit' and status = 'needs_reconnect' and updated_at > now() - interval '1 hour';
```

## Relay pool operations

With `RELAY_POOL=on`, each user-paid write leases one row of `relay_channels`
(a channel account) for as long as it takes to submit and confirm, then gives
it back (`frontend/lib/stellar/channel-pool.ts`). A request that finds every
channel leased asks again every 500 ms and gets a 503 with `Retry-After: 5`
after 20 s.

### Runbook: how many channels (DOQ-8)

Size the pool from how long a write holds its channel (H, lease to release).
Measured on 2 Nov 2026 (local stack, public testnet RPC, 40 channels, 205
writes): a single write held it 3.3 to 8.5 s (five runs; where in the 5 s
ledger cycle it was sent decides most of that), and 30 writes at once held
theirs p50 7.4 s, p95 10.3 s, max 10.9 s. Most of H is the ledger (one closes every 5 s) and RPC
round trips; leasing and releasing take about 10 ms each. On 1 Nov the same
code held about 15 to 20 s per write because the public RPC answered slowly.

A burst of B writes on C channels runs in waves of C. Wave k waits about
k × H for a channel and answers after about (k + 1) × H:

| Channels for a burst of B | What happens |
| --- | --- |
| C ≥ B | One wave: every write answers in about H (p50 7.5 s at 30 writes) |
| B/2 ≤ C < B | The second wave answers after about 2H (15 to 21 s). With a slow RPC (H near 20 s) it passes the 20 s lease wait and gets 503s. That happened on 1 Nov: 100 writes on 40 channels, 80 served, 20 × 503. |
| C < B/2 | 503s on any day |

So:

- **Keep C at about 1.25 × the largest burst you expect, and never below it.**
  40 channels (today) cover a 30-write burst. For 40 at once, seed 50.
- **About 50 is the useful ceiling on testnet.** A ledger takes at most 580M
  instructions and one paid write uses about 10.2M, so about 57 fit, shared
  with everyone else's traffic. Past that, more channels don't land more writes
  per ledger. Check `ledgerMaxInstructions` and measure H again before sizing
  the pool for mainnet; there, each channel pays its fees in real XLM.
- **Steady throughput is C / H:** 40 / 7.4 s ≈ 5.4 writes a second
  (about 27 per ledger) on a good day, about 2.4 a second with a slow RPC.

To add channels, run `node scripts/seed-relay-channels.mjs --count=<C>` from
`frontend/` with the deployment's `RELAY_CHANNEL_SEED` (`--dry-run` first).

To measure H again, set `RELAY_TIMING=on` on the deployment and run the load
test (`frontend/scripts/load-test/README.md`, "Where the time goes"). H is the
total minus the `funded` and `lease` steps. In the logs:

- `leaseTries` above 1: the pool was full; that write waited for a channel.
- High `state`, `simulateMeasure`, `simulateCharge` or `send`: the RPC is
  slow. A dedicated provider (`SOROBAN_RPC_URL`) is the fix, not more
  channels.
- `poll` minus `pollAfterCloseMs` is the wait for the ledger; `retryWait`
  above 0 means the network refused a submission and the write waited a
  ledger to retry.

### Runbook: after a testnet reset

Testnet is reset from time to time, and a reset deletes every account on it:
the relay channels, the relayer, and every user's testnet smart wallet. The
`relay_channels` rows survive in the database but point at accounts that no
longer exist, so with `RELAY_POOL=on` every pooled write fails until the pool
is reseeded (a leased channel that is missing on-chain answers 503).

1. Set `RELAY_POOL` to off (unset it) in Vercel and redeploy, so paid writes go
   back to the relayer while you reseed. Friendbot recreates the relayer on its
   next funding check.
2. Run the seed script against the deployment's database, from `frontend/`,
   with that deployment's `NEXT_PUBLIC_SUPABASE_URL` and
   `SUPABASE_SERVICE_ROLE_KEY`:

   ```bash
   RELAY_CHANNEL_SEED=<seed> node scripts/seed-relay-channels.mjs --dry-run
   RELAY_CHANNEL_SEED=<seed> node scripts/seed-relay-channels.mjs
   ```

   With the same seed it recreates and funds every missing account and keeps
   the rows. `RELAY_CHANNEL_SEED` is stored as a sensitive variable in Vercel
   and cannot be read back, so if you no longer have it, generate a new one
   (`openssl rand -hex 32`), set it in Vercel first, then run the script with
   it: a new seed re-keys every row to the new accounts instead of adding
   rows. Rerun it if any channel is reported as skipped (Friendbot was busy).
3. Check: `select count(*), count(*) filter (where lease_id is not null) from
   public.relay_channels;` shows every channel, none leased.
4. Set `RELAY_POOL=on` again and redeploy (a new seed also needs this redeploy
   to reach the server).

Users' smart wallets and everything anchored before the reset are gone from
the ledger too. Recovering those is outside this runbook.

## Known advisory

`get_advisors` reports two `SECURITY DEFINER` warnings for
`public.rls_auto_enable()`. That function is a Supabase platform event trigger
that auto-enables RLS on new public tables. It predates this schema and is not
callable in a meaningful way over RPC (an event-trigger function errors outside
its trigger context), so it is left as-is.
