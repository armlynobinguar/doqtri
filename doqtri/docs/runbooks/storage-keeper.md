# Runbook: the scheduled storage keeper (WP-4.8, DOQ-77)

Soroban storage has a TTL. When an entry's TTL runs out it is archived, and
everything that reads it fails until someone restores it: the audit page
(`/d/<docId>`), README badges, embed cards, sign-offs, and passkey wallets
signing at all. Writes extend only the entries they touch, so a document
nobody edits for 90 days archives. This must run before mainnet.

`keeper/` extends what is close to expiry. `.github/workflows/keeper.yml` runs
it every day, and each run is recorded on `/admin/ops`. This page is for the
person who sets it up and answers its alerts.

## What it keeps

Every contract in `keeper/src/targets.mjs` for the network, plus the passkey
wallets it finds:

| Covers | Testnet id | Entries |
|---|---|---|
| DoqtriRegistry | `CCCIDUCF…F6QRJ` | instance, code, `Doc`, `Node`, `Workspace`, `DocWorkspace` |
| DoqtriSignoff | `CATXDMFV…V6CD` | instance, code, `Reviewers(doc)`, `Attestations(doc, version)` |
| TemplateMarket | `CA6YPRXQ…BCC2` | instance, code, `Template`, `Purchase` |
| FeeForwarder | `CCBBXJSS…UBHV` | instance, code |
| WebAuthn verifier (SDF, shared) | `CC7EKIHQ…OM3F` | instance, code, Doqtri wallets' entries only |
| Threshold policy (SDF, shared) | `CB3FATQK…ROBCEG` | instance, code, Doqtri wallets' entries only |
| Passkey wallets | one per user | instance, own storage, smart-account code `1b5f4534…` |

Wallets are found in registry owners, workspace members, reviewers and
attestations, market buyers, and the app's `smart_wallets` table. Only
instances of the canonical smart-account wasm are kept.

## Why GitHub Actions, and not the app's daily cron

The app's `/api/chain/jobs` looked like the obvious place. It isn't the right
one:

- **It runs every minute.** pg_cron calls it every minute, and Vercel once a day
  as a backstop. A TTL sweep would need its own once-a-day gate.
- **Its time budget is shared.** It has 300 s (`maxDuration`) for five jobs. A
  full keeper run reads about 2,500 entries, pages stellar.expert's listing
  (which rate-limits), and sends and polls a transaction per batch. That takes
  minutes on its own.
- **The key would sit in the app.** The keeper's operator key pays rent. In
  GitHub it is a repository secret that only this workflow reads; in Vercel it
  would be one more key in the app's server environment.
- **Failures should be loud.** A failed workflow run is a red X, an email to
  whoever last changed the schedule, and a summary page. A failed step inside a cron that answers
  200 for the other four jobs would be a log line.

The app still does what it does best. It stores each run (`keeper_runs`), shows
them on `/admin/ops`, answers the keeper's wallet list and 24-hour spend, and
raises the alarm there when no run has been recorded for a day.

## One-time setup

1. **Apply the migration** `doqtri/backend/migrations/20261210100000_keeper_runs.sql`
   (then `pg_prove … tests/keeper_runs.test.sql`). Mark it applied in
   `doqtri/backend/README.md`.
2. **App token.** Generate one (`openssl rand -hex 32`). Set it as
   `KEEPER_APP_TOKEN` in the app's Vercel environment and redeploy.
3. **Keeper key.** Create a new testnet account and fund it with Friendbot. It
   must not be a Doqtri admin, revoker or relayer key: extending is
   permissionless, and this key should hold only rent money.
4. **Repository secrets** (Settings → Secrets and variables → Actions):
   - `KEEPER_SECRET_TESTNET`: the key's secret.
   - `KEEPER_APP_TOKEN`: the same value as in step 2.
5. **Repository variables:**
   - `KEEPER_APP_URL`: the app's origin (`https://<host>`, no path).
   - Optional: `KEEPER_MAX_FEE_XLM` (per run, default 25) and
     `KEEPER_DAILY_CAP_XLM` (per rolling 24 hours, for example 60).
   - Optional: `KEEPER_REPORT_ARCHIVED_WALLETS=true` (see "Archived wallets" below).
6. **First run by hand.** Actions → Storage keeper → Run workflow, network
   `testnet`, mode `dry-run`. Read the summary. Then run it with mode `extend`.
7. **Check `/admin/ops`.** The Storage keeper table lists the run, and
   "Storage keeper: last run" is ok.

Without `KEEPER_SECRET_TESTNET`, the scheduled run is a dry run: it reports
but pays nothing, and the dashboard warns "Dry run only". Without
`KEEPER_APP_URL` and `KEEPER_APP_TOKEN`, runs are not recorded and no daily cap
applies; the workflow says so on every run.

## Every day

The workflow runs at 04:17 UTC. Nothing to do while:

- the run is green;
- `/admin/ops` shows "Storage keeper: last run" and "last result" ok;
- "Storage TTL, nearest entry" is 14 days or more.

The job summary on each run lists, per contract and wallet type, the entries
checked, expiring, archived and extended, the fewest days left before and
after, the fees against the cap, and anything that needs attention. The full
JSON report is the run's `keeper-report-<network>` artifact, kept 90 days.

## When it fails

| Exit | Dashboard | What happened | Do |
|---|---|---|---|
| 1 | last result: Failed | A batch failed simulation or sending, a transaction is unconfirmed, the fee cap stopped it, or RPC or stellar.expert was unreachable | Read the summary's Failed list. If the cap stopped it, rerun with a higher `max_fee_xlm` or wait a day; it resumes with the nearest entries. If one is unconfirmed, look up the hash before rerunning. If simulation failed on resources, rerun by hand with `--batch-size 10` |
| 2 | — | Configuration: no mainnet flag, bad variable | Fix the variable the error names |
| 3 | last result: Archived entries | Something already archived | Restore it (below), then extend |
| 4 | last result: N near expiry | Entries with 14 days or less were not extended: a dry run (no key), the fee cap, or a failed batch | Fix the cause and rerun with mode `extend` |

No run recorded for 26 hours turns "last run" to warn, and 50 hours to crit.
Check the Actions tab: in a public repository GitHub turns off scheduled
workflows after 60 days without repository activity, and re-enabling them is
one click there.

## Restoring archived entries

The scheduled run never restores. Restoring costs more than extending, and an
archived entry deserves a look first. By hand, from a checkout:

```sh
cd keeper && npm ci
# What is archived, and what restoring it costs (nothing is sent):
node bin/doqtri-keeper.mjs restore --dry-run --json restore-plan.json
# One contract only, e.g. the FeeForwarder:
node bin/doqtri-keeper.mjs restore --dry-run --contract CCBBXJSS7DUT34QDJOMZLAYMYOT4Q73NUSY573G4STXFUBSYXDKUBUHV
# Then for real, with the keeper key in a file outside the repo:
node bin/doqtri-keeper.mjs restore --contract <id> --secret-file ~/.keeper-secret --max-fee-xlm 10
node bin/doqtri-keeper.mjs extend  --contract <id> --secret-file ~/.keeper-secret
```

A restored entry gets the network's minimum TTL (about 7 days on testnet), so
always extend after restoring. The shared verifier and policy are SDF's
contracts: restoring their instance or code is permissionless and helps every
wallet on the network.

### Archived wallets

Old wallets archive when nobody uses them: test wallets from e2e runs, users
who signed up once. With `KEEPER_REPORT_ARCHIVED_WALLETS=true`, their entries
are listed in the summary but no longer fail the run. Archived contracts, and
the shared verifier's and policy's own instance and code, always fail it. A
user whose wallet is archived can't sign until it is restored; restore a
wallet on request with `--contract <wallet C…>:wallet`.

## Fees

Rent grows with entry size and with the days added. On testnet, live state is
past the network's target size, so rent is much higher than on mainnet. Testnet
XLM is free: top the key up with Friendbot.

- The fee cap is per run (`KEEPER_MAX_FEE_XLM`, default 25). The run stops
  before the batch that would pass it, so it never pays more than the cap.
- `KEEPER_DAILY_CAP_XLM` also holds across reruns: before each run the keeper
  asks the app what it spent in the last 24 hours and takes only what is left.
- Most urgent first: when the cap stops a run, it has spent on the entries
  closest to archiving.
- `/admin/ops` shows "Storage keeper fees, 24 h".

## Mainnet

The workflow is ready but off. To turn it on:

1. Deploy what mainnet needs and add each contract id to `CATALOG.mainnet` in
   `keeper/src/targets.mjs` (today it lists the registry, the verifier and the
   policy).
2. Create and fund a mainnet keeper account. Set `KEEPER_SECRET_MAINNET`, and
   `KEEPER_MAINNET_RPC_URL` to a mainnet RPC (a secret, since it may carry an
   API key).
3. Set the variables `KEEPER_MAINNET_ENABLED=true` and
   `KEEPER_NETWORKS=["testnet","mainnet"]`, and a mainnet-sized
   `KEEPER_MAX_FEE_XLM` / `KEEPER_DAILY_CAP_XLM`.
4. Run it by hand with network `mainnet`, mode `dry-run`, then `extend`.

## Read-only testnet check, 2026-12-10

`extend --dry-run --max-fee-xlm 60`, from this branch, at ledger 6172968.
Nothing was signed or sent:

| Covers | Checked | Expiring | Archived | Fewest days left |
|---|---:|---:|---:|---:|
| registry | 1,164 | 0 | 0 | 86.8 |
| signoff | 106 | 0 | 0 | 86.9 |
| market | 62 | 0 | 0 | 32.2 |
| fee-forwarder | 2 | 0 | **2** | archived |
| webauthn-verifier | 2 | 0 | 0 | 176.9 |
| threshold-policy | 162 | 16 | **146** | 1.9 |
| wallet | 965 | 63 | **901** | 0.1 |

- 2,463 entries checked. stellar.expert listed 1,163 registry, 105 signoff and
  61 market entries, and 873 for the shared policy, of which 160 name a Doqtri
  wallet.
- **160 passkey wallets** found (of 162 contract addresses checked). 154 of
  their instances are archived, 6 have about a day left.
- **FeeForwarder: instance and code archived.** User-paid writes through it
  fail until it is restored.
- **Threshold policy: instance archived, code 4.8 days left.** It is SDF's
  shared contract; wallets that use it can't sign until it is restored.
- 79 entries would be extended, in 4 batches, for an estimated 24.0 XLM.
- Exit 3 (archived entries), with 1,096 alerts: 1,049 archived and 47 near
  expiry.

None of this was restored or extended here: that was out of scope for the
change that added the keeper. Restore the FeeForwarder and the policy first,
then decide about the wallets (above).
