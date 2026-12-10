# doqtri-keeper

Keeps the on-chain storage of every contract and passkey wallet Doqtri depends on live. Soroban entries expire when their TTL runs out, and anyone may pay to extend or restore them. If one archives, audit pages (`/d/<docId>`), README badges, embed cards, sign-offs and passkey signing break. This CLI lets any funded Stellar account keep them live. MIT licensed.

It runs daily from GitHub Actions (`.github/workflows/keeper.yml`) and can be run by hand.

```sh
cd keeper && npm install
node bin/doqtri-keeper.mjs inspect                       # read-only report
node bin/doqtri-keeper.mjs extend --dry-run              # what would be extended, with simulated fees
node bin/doqtri-keeper.mjs extend --secret-file ~/.keeper-secret   # extend entries with 30 days or less left
node bin/doqtri-keeper.mjs restore --dry-run             # archived entries and what restoring them costs
```

Keep the operator secret in a file only you can read (`chmod 600 ~/.keeper-secret`), outside any repo. `KEEPER_SECRET` in the environment also works.

## What it covers

With no `--contract`, every contract in the network's catalog (`src/targets.mjs`), each with its own key provider:

| Covers | Provider | Entries |
|---|---|---|
| DoqtriRegistry | `registry` | instance (`Admin`, `Revoker`), code, every `Doc`, `Node`, `Workspace`, `DocWorkspace` |
| DoqtriSignoff | `signoff` | instance (`Registry`), code, `Reviewers(doc)` and `Attestations(doc, version)`, probed for every registry document and each of its versions |
| TemplateMarket | `market` | instance (`Config`, the token allow-list), code, `Template(id)`, `Purchase(id, buyer)` |
| FeeForwarder | `generic` | instance and code (it stores nothing else) |
| WebAuthn verifier, threshold policy | `shared` | instance and code, and only the entries that name a Doqtri wallet: these are SDF's canonical contracts, used by every wallet on the network |
| Passkey smart wallets | `wallet` | each wallet's instance, its listed storage (signers, rules) and the smart-account code (`1b5f4534…`) |

Mainnet's catalog has the registry and the canonical wallet contracts; add the others there when they deploy.

**Wallets** come from three places: contract addresses found in registry documents (owners), workspaces (owners and members), sign-off reviewers and attestations, and market data; the app's `smart_wallets` (with `--app-url`); and `--wallets <file>`. A candidate is kept only if its instance runs the canonical smart-account wasm.

**Keys** come from stellar.expert's storage listing, the contracts' RPC events (about 7 days), probes built from what was read, and `--keys` files. Every TTL is then read over Stellar RPC.

## How a run decides

- **Only extends what needs it**: live entries with 30 days or less left (`--threshold-days`), to 90 days (`--extend-to-days`), fewest days left first, in transactions of 20 (`--batch-size`).
- **Fee cap**: it stops before the batch that would pass `--max-fee-xlm` (default 25). With `--daily-cap-xlm` and `--app-url`, it also stays inside what is left of a rolling 24-hour cap, counted from the app's run log, so reruns can't add up past it.
- **Dry run**: `--dry-run` simulates every batch and reports the plan and estimated fee. It signs and sends nothing and needs no key.
- **Alerts**: an entry with 14 days or less left (`--alert-days`) that this run did not extend, an archived entry, or a missing instance or code entry. Alerts make the run exit 4 (3 for archived). `--report-archived-wallets` lists archived wallet entries without alerting; archived contracts, and the shared verifier's and policy's own instance and code, still alert.
- **Testnet by default.** The public network needs `--network-passphrase` and `--allow-mainnet`.
- **Safe to rerun**: an extended entry has 90 days left, so the next run skips it.

## Reports

- `--json out.json`: every entry and its status, counts, per-type totals (`byRole`), alerts, fees, transaction hashes and failures.
- `--summary-md <file>`: a Markdown summary (the workflow appends it to the job page).
- `--app-url <url>` with `KEEPER_APP_TOKEN`: reads the app's wallets and 24-hour spend first, and records the run at `/api/ops/keeper` afterwards. It shows on `/admin/ops`.

Exit codes:

- `0`: done.
- `1`: a batch failed, was unconfirmed or hit the fee cap, or the run hit an error.
- `2`: usage or configuration error.
- `3`: `extend` found archived entries, which need `restore`.
- `4`: entries within `--alert-days` of expiry were left unextended.

Run `node bin/doqtri-keeper.mjs --help` for all options. The runbook for the scheduled job is [doqtri/docs/runbooks/storage-keeper.md](../doqtri/docs/runbooks/storage-keeper.md). Key discovery, limitations and the equivalent `stellar` CLI commands are in [docs/sprint-2/keeper.md](../docs/sprint-2/keeper.md).

```sh
npm test   # unit tests, no network
```
