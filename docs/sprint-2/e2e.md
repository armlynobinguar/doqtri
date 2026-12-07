# Testnet end-to-end suite (WP-4.8)

`doqtri/frontend/scripts/testnet-suite.mjs` is one Node script. It exercises Doqtri's contracts, sign-in, keeper and verifier on Stellar testnet, and writes down every transaction it sent. It is not a Playwright test and it is not part of CI.

Evidence of the last full run (run id `20261207T063551`, Node 26.12): [evidence/e2e-20261207T063551.md](evidence/e2e-20261207T063551.md).

## Run it

```sh
cd keeper && npm install
cd ../doqtri/frontend && npm install
npm run testnet-suite
```

A run takes about 20 minutes. Most of that is waiting for ledgers: the suite sends its 200 transactions one at a time, and each takes about 5 seconds. The first run also has Friendbot create 56 accounts, which adds about 5 minutes.

The exit code is 0 when the run is complete: every step ran, every target was met and every transaction ended as expected. Otherwise it is 1. The evidence is written either way. Each transaction is recorded when it is signed, before it is sent, and looked up on Horizon at the end. So a run that stopped halfway shows what reached a ledger and what did not. Two cases are not covered. A process that is killed writes nothing. The keeper's transactions are read from its report, so a keeper that dies before writing its report leaves them out.

## What it needs

- Node 22.18 or later. The published verifier needs it, and the script imports three of the repo's TypeScript files directly.
- Network access to the testnet RPC (`soroban-testnet.stellar.org`), Horizon (`horizon-testnet.stellar.org`), Friendbot, `staging.doqtri.xyz`, the npm registry and `api.stellar.expert`.
- SEP-10 switched on on staging.
- No secret and no local Stellar identity. The suite never reads a Doqtri key.
- No environment variable. The script reads none. The programs it starts inherit the caller's environment, which matters in two places. The keeper could be pointed elsewhere by `KEEPER_RPC_URL` or `KEEPER_NETWORK_PASSPHRASE`, so the suite gives it the testnet RPC and passphrase on the command line, where they take precedence. `npm install` of the verifier follows the caller's npm configuration, so the evidence records the URL and integrity hash of the package it installed.

It stops before doing anything if the RPC does not serve testnet. It also stops if staging's `stellar.toml` or its SEP-10 challenge is for another network, or if staging's `WEB_AUTH_ENDPOINT` is on another host.

## What it covers

1. **Accounts.** It generates 56 throwaway accounts and has Friendbot create each: 3 owners, 51 reviewers, 1 stranger and 1 keeper operator. There are 51 reviewers because the cap of 50 attestations on one version can only be reached by 50 different accounts.
2. **SEP-10 on staging.** One owner and one reviewer sign in. The suite reads the endpoint and the signing key from `https://staging.doqtri.xyz/.well-known/stellar.toml`, checks that the challenge is signed by that key, signs it, and posts it back for a token. It then trades the token for a session at `/api/auth/wallet/session`, as the app does. It records the HTTP statuses, the token's issuer, and that the token and the session are for the account. It keeps no token and no cookie.
3. **Anchoring.** Owners anchor 6 generated markdown files on the DoqtriRegistry with `register_document`, then 4 new versions with `update_document`. Every version's file is kept in the evidence folder.
4. **Sign-off.** Owners name reviewers on DoqtriSignoff with `add_reviewer` and take some off with `remove_reviewer`. Reviewers sign with `attest`, on current and on older versions.
5. **Refusals.** It sends every call DoqtriSignoff refuses. See [Refusals](#refusals).
6. **Keeper.** From the operator account it runs `doqtri-keeper` over this run's entries on both contracts: `inspect`, `extend` with a forced threshold, and `extend` again, which must select nothing. The operator is a throwaway account: Friendbot created it and the suite generated its key. It is not Doqtri's deployer, not an admin of either contract, and owns no document. The suite restores nothing. One restore is already on record: the [2026-12-03 run in keeper.md](keeper.md#live-testnet-run-2026-12-03).
7. **Verifier.** It installs the published `@usedoqtri/stellar-verify@0.1.0` from npm into an empty directory and runs 19 checks against the public RPC: files, documents, export bundles and attestations. Eight of them must come back `mismatch`, a tampered file among them.
8. **Evidence.** It looks every transaction up on Horizon and writes the files listed under [Evidence](#evidence).

It also reads the registry's WASM hash before and after the run. The two must be equal. The suite calls no admin or upgrade function on any contract.

## Refusals

DoqtriSignoff defines seven errors. It also requires the owner's signature on `add_reviewer` and `remove_reviewer`, and the reviewer's own on `attest`. The suite shows each of these as a failed transaction on the ledger.

| Refusal | Call | Error |
|---|---|---|
| A non-owner assigns a reviewer | `add_reviewer` signed by the stranger | `Error(Auth, InvalidAction)` |
| A non-owner removes a reviewer | `remove_reviewer` signed by the stranger | `Error(Auth, InvalidAction)` |
| Someone else attests in a listed reviewer's name | `attest` signed by the stranger | `Error(Auth, InvalidAction)` |
| A non-reviewer attests | `attest` | `#2 NotReviewer` |
| A removed reviewer attests | `attest` | `#2 NotReviewer` |
| A duplicate attestation | `attest` | `#6 AlreadyAttested` |
| An attestation of a version that does not exist | `attest` with version 99 | `#5 InvalidVersion` |
| An attestation of version 0 | `attest` | `#5 InvalidVersion` |
| A reviewer for a document that was never anchored | `add_reviewer` | `#1 DocumentNotFound` |
| A reviewer who is already listed | `add_reviewer` | `#3 ReviewerExists` |
| The removal of someone who is not a reviewer | `remove_reviewer` | `#2 NotReviewer` |
| A 21st reviewer on one document | `add_reviewer` | `#4 TooManyReviewers` |
| A 51st attestation on one version | `attest` | `#7 TooManyAttestations` |

How a refused call becomes a transaction:

- The suite simulates the call first, with the signer's authorization attached. The simulation must fail with the expected error.
- RPC prepares no transaction whose simulation fails. So the suite takes the footprint and resources of the last successful call to the same function, points them at the refused call's document and version, and sends the call with those.
- The network includes the transaction, charges its fee and records it as failed.
- The suite reads the error back from the transaction's `host_fn_failed` diagnostic event and compares it with the expected one. A failed transaction with any other error stops the run.

Horizon and stellar.expert show that the transaction failed. The error itself is in RPC's diagnostic events, which RPC keeps for about 7 days. After that, the evidence file is the record of which error it was.

The two caps need the most transactions. One document gets 20 reviewers, and a 21st is refused. Those 20 attest and are removed, 20 more are named, attest and are removed, and 10 more are named and attest. That makes 50 attestations on one version. A 51st reviewer is named, and their attestation is refused.

## Targets

The run is measured against these. The evidence file has the numbers.

| Target | Needed | How it is counted |
|---|---|---|
| Testnet transactions from the suite | 120 | Transactions the suite's accounts signed that Horizon shows as successful. The refusals fail on purpose and are not counted. Friendbot's funding transactions are not counted. |
| Attestations | 20 | Successful `attest` transactions |
| Reviewer assignments | 10 | Successful `add_reviewer` transactions, with at least 1 `remove_reviewer` |
| TTL-extension transactions | 20 | Shown as two numbers: this run's own `extend` transactions, and the 58 on record before it. 57 of those are one keeper run by Doqtri's own deployer account on 2026-12-07 ([evidence/keeper-extend-2026-12-07.md](evidence/keeper-extend-2026-12-07.md)). 1 is from 2026-12-03 ([keeper.md](keeper.md#live-testnet-run-2026-12-03)). |
| TTL extensions signed by a throwaway account that is not Doqtri's deployer | 1 | This run's, and the one of 2026-12-03, as two numbers |
| Verifications | 10 | Checks whose result is the expected one |

The suite itself sends few TTL extensions: the keeper puts 20 entries in one transaction, and a run has 22 entries of its own (6 documents, 6 reviewer lists and 10 attestation lists), so it sends 2. The minimum of 20 is met only together with the 57 transactions of the 2026-12-07 keeper run, which Doqtri's deployer account sent.

What the suite adds is extensions signed by an account that is not the deployer. That account is the suite's keeper operator: a throwaway account that Friendbot created and whose key the suite generated. It is not an admin of either contract and owns no document. The 2026-12-03 extender was a throwaway account of the same kind, made for that run.

Most of the sign-off numbers come from one document. The cap test puts 51 assignments, 50 attestations and 40 removals on the document whose id ends in `-cap`, and 40 of its reviewers are removed right after they sign, to make room for the next round. The other five documents have 12 assignments, 20 attestations and 2 removals, so the minimums of 10 and 20 are met without the cap document. The transaction total includes the keeper's own transactions.

## Accounts and keys

The secret keys of the 56 accounts are in `doqtri/frontend/scripts/.testnet-suite-keys.json`. The file is gitignored and readable only by its owner. It holds testnet keys only, and nothing else reads it. The suite prints no secret and writes none to the evidence. The keeper gets the operator's secret in the `KEEPER_SECRET` environment variable of its own process.

A later run reuses the accounts. Delete the file to start with new ones. After a testnet reset the accounts are gone; the suite funds them again.

## Run it again

- Every run has a run id, its start time in UTC, and every document id carries it: `doq68-<run id>-a`. A second run anchors new documents and needs no cleanup.
- The evidence files and folder are named by the run id, so no run replaces another run's record. A run that stopped leaves its own files, marked not complete. Delete the files of the runs you do not want on record.
- The first run creates a wallet user on staging for each of the two accounts that sign in. Later runs sign in to the same two users. See [Side effects](#side-effects).
- The keeper's threshold is forced to 100 days. Until about 27 December 2026 that selects only the run's own entries, which start with 90 days. After that the instance and code entries of both contracts fall under 100 days too, so the operator also extends those. That costs more. If it would pass the keeper's 25 XLM cap, the keeper stops there and the suite reports the run as not complete.

## What it does not cover

- **The web app.** The suite creates no note through the app, so these documents appear in no workspace. The Playwright suite covers the app. What the app does show of them is under [Side effects](#side-effects).
- **Smart wallets, SEP-45, the relay and paid writes.** Every transaction here is signed and paid by a classic `G…` account, straight to RPC.
- **The rest of the registry.** Workspaces, node records, `anchor` and the registry's own errors are not exercised.
- **Mainnet.** The suite refuses any network but testnet.
- **Later state.** The verifier's results are true for the moment of the run. A bundle of an older version is checked through its transaction, which public RPC keeps for about 7 days.
- **Restore.** The suite restores nothing. The one restore on record is the [2026-12-03 run in keeper.md](keeper.md#live-testnet-run-2026-12-03). The restore of a temporary entry is covered by the keeper's unit tests only.

## Side effects

The suite writes to the same two testnet contracts the app uses. Its transactions are therefore visible wherever those contracts are read. These are facts about the code, in `doqtri/frontend`:

- **Public counters.** `lib/site-stats.ts` builds the landing page's numbers for the contracts a deployment is configured with. The transaction count is stellar.expert's invocation count for each contract. The average fee is measured over the 40 newest transactions that called the contracts and is kept for 6 hours. The suite's transactions are counted in both, like anyone else's.
- **Event index.** `lib/stellar/events-indexer.ts` copies every DoqtriRegistry and DoqtriSignoff event into the `chain_events` table. Each deployment that indexes these two contracts stores the suite's events.
- **Audit pages.** `app/d/[docId]/page.tsx` renders any document on the registry from the chain. Every `doq68-<run id>-...` document therefore has a public audit page at `/d/<id>`, reachable by its URL.
- **Staging users.** The two sign-ins create two wallet users on staging, once. Later runs sign in to the same two. The same file counts sign-ups for the landing page, so staging's count includes them.

The suite sends no HTTP request to any deployment other than the two sign-ins on staging, and it writes to no database directly.

## Evidence

In [evidence/](evidence/), named by the run id:

- `e2e-<run id>.md`: the readable record. Targets, accounts with the transaction that created each, sign-ins, documents, refusals, keeper steps, verifications, then every transaction with its ledger, time, result and fee from Horizon, each hash linked to stellar.expert.
- `e2e-<run id>.json`: the same as data.
- `e2e-<run id>/`: the anchored markdown files (`<doc id>-v<n>.md`), the tampered copy, the export bundles, the keeper's key file and its JSON reports.

To check a kept file yourself, from the repository root:

```sh
npx @usedoqtri/stellar-verify@0.1.0 file docs/sprint-2/evidence/e2e-<run id>/<doc id>-v<n>.md <doc id>
```

The pure parts of the script (target counting, the evidence text, the footprint and key helpers) have unit tests in `doqtri/frontend/scripts/testnet-suite.test.ts`. They use no network.

## Runs on 2026-12-07

The suite was written and debugged on 2026-12-07, with the same 56 accounts. Those runs are on the ledger too, so the accounts' histories show more than the run in the evidence file. Each used its own document ids. Counts are transactions the suite's accounts signed, as Horizon shows them; the fees are Horizon's `fee_charged`.

| Run id (document ids) | What it was | Transactions | Fees charged |
|---|---|---|---|
| `doq68-probe-1796619291063` | First check that a refused call can be sent: 3 calls, 2 refusals | 5 | 0.3 XLM |
| `20261207T050153` | Full run. Stopped in the cap rounds on a dropped RPC connection, with 184 transactions in its own record. One more had been delivered before the connection dropped and was not recorded. The keeper and the verifier did not run. The script now retries a dropped connection and records each transaction before sending it. | 185 on Horizon; 184 in its own record, 12 of them refusals | 8.58 XLM |
| `20261207T052342` | Short run without the cap rounds, to check the keeper steps. One extend, and one restore on the superseded registry, a step the suite no longer has. | 52 (11 refusals) | 3.6 XLM |
| `20261207T052935` | Short run without the refusals and the keeper, to check the verifier steps | 38 | 2.6 XLM |
| `20261207T053410` | Full run, complete, with the restore step. Its evidence was replaced by the next run's. | 195 (13 refusals) | 11.2 XLM |
| `20261207T055404` | Full run, complete, with the restore step. Its evidence was replaced by the next run's, after a review: the restore step was dropped, the evidence is named by run id, and the other documents reach the minimums without the cap document. | 195 (13 refusals) | 11.2 XLM |
| `20261207T063551` | Full run, complete. This is the run in the evidence file. | 200 (13 refusals) | 11.8 XLM |

Together the 56 accounts paid 49.3 XLM in fees on 2026-12-07, by their balances.
