# TTL keeper runbook (WP-4.8)

`keeper/` is an MIT-licensed CLI that keeps Doqtri's contract storage live on Stellar. It was built for DoqtriRegistry, and since 2026-12-07 it also covers DoqtriSignoff. Since DOQ-77 it covers every contract and passkey wallet Doqtri depends on by default, and runs daily from `.github/workflows/keeper.yml`; that schedule's runbook is [doqtri/docs/runbooks/storage-keeper.md](../../doqtri/docs/runbooks/storage-keeper.md). It inspects TTLs, extends entries that are close to expiring, and restores archived ones. Extending and restoring are permissionless on Soroban, so any funded account can run it. That account doesn't need to be the contract admin or a document owner.

Why it matters: the records migrated to registry v2 on 2026-10-19 were extended to 90 days, so the first of them were due to expire in mid-January 2027. Writes made by the app extend only the entries they touch. The run on 2026-12-07 extended every entry the keeper found on both contracts to 120 days, so those entries now live until about 6 April 2027. An entry written after that run gets the contract's own 90 days, so it can expire before that date.

Registry (testnet): `CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ`.

DoqtriSignoff (testnet): `CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD`. See [DoqtriSignoff](#doqtrisignoff).

## Install

Node 20 or later.

```sh
cd keeper
npm install            # @stellar/stellar-sdk only (vitest for tests)
node bin/doqtri-keeper.mjs --help
```

`npm link` (or `npx .`) puts the `doqtri-keeper` command on the PATH.

## Configuration

| Setting | Flag | Env | Default |
|---|---|---|---|
| Operator key, for extend and restore only | `--secret-file <path>` | `KEEPER_SECRET` | none. Not needed for `inspect` or `--dry-run` |
| RPC | `--rpc <url>` | `KEEPER_RPC_URL` | `https://soroban-testnet.stellar.org` |
| Network | `--network-passphrase <p>` | `KEEPER_NETWORK_PASSPHRASE` | testnet |
| Contracts | `--contract C...[:provider[:role]]` (repeatable) | | every contract in `keeper/src/targets.mjs` for the network (DOQ-77) |
| Wallets | `--wallets <file>`, `--app-url` | `KEEPER_APP_URL`, `KEEPER_APP_TOKEN` | found in registry, signoff and market data |
| Alert window | `--alert-days <n>` | | 14 |
| Daily cap | `--daily-cap-xlm <n>` | `KEEPER_DAILY_CAP_XLM` | none: the run cap alone |
| Threshold | `--threshold-days <n>` | | 30 |
| Extend to | `--extend-to-days <n>` | | 90, the contract's own `TTL_EXTEND` |
| Batch size | `--batch-size <n>` | | 20 entries per transaction |
| Fee cap | `--max-fee-xlm <n>` | | 25 XLM per run |

The public network is refused unless `--allow-mainnet` is passed. The scheduled workflow runs mainnet only behind `KEEPER_MAINNET_ENABLED` (see the storage keeper runbook). The keeper also asks the RPC which network it serves, and stops if that isn't the passphrase it was given.

Keep the operator secret in a file outside the repo, readable only by you (`chmod 600 ~/.keeper-secret`, then `--secret-file ~/.keeper-secret`), or in `KEEPER_SECRET`. The keeper never prints it. Error messages are one line, and any URL in them is cut to its origin, so an RPC key in a URL path or query never appears.

## Commands

```sh
doqtri-keeper inspect [--json report.json]
doqtri-keeper extend  [--dry-run] [--threshold-days 30] [--extend-to-days 90] [--batch-size 20]
doqtri-keeper restore [--dry-run]
```

- **inspect** is read-only. For every entry it prints the status, days left, the `liveUntilLedgerSeq` ledger, the durability and a label. Statuses:
  - `live`: more than the threshold left.
  - `expiring`: live, with the threshold or less left.
  - `archived`: the RPC returned the entry but its TTL has run out.
  - `missing`: the RPC returned nothing for the key.

  It also prints coverage: how many documents it found, and how many of the node records those documents count it holds keys for.
- **extend** selects only `expiring` entries; everything above the threshold is skipped and costs nothing. It sends them in batches of `ExtendFootprintTTL` transactions, with the entries in the read-only footprint. Each transaction is simulated, assembled with the simulated resources and fee, signed by the operator, submitted, and polled until it lands. `--extend-to-days` must be above `--threshold-days`, so an entry it extends isn't selected again on the next run.
- **restore** selects `archived` persistent entries, including the instance and code, and sends batches of `RestoreFootprint` transactions with the entries in the read-write footprint, built the same way as extend. Archived temporary entries are listed as cannot restore, and so are missing entries, with the reason "not served by RPC". A restored entry gets the network's minimum persistent TTL, about 7 days on testnet, so run `extend` after it.
- **`--dry-run`** works on extend and restore. It builds and simulates every batch, then prints the plan and the estimated resource fee. It doesn't sign or submit anything and needs no key.
- **`--json <path>`** writes the full report: counts (inspected, live/expiring/archived/missing, extended or restored, planned, skipped, unrestorable, failed), the fee total, every transaction hash, the failures with their errors, and every row. If the run stops on an error, the report is still written with everything known up to that point, plus the error.

Batches and fees:

- A batch that fails simulation or submission is reported, and the other batches still run. If simulation fails on resource limits, lower `--batch-size`. The batch that holds the WASM code entry is the largest.
- **Fee cap.** Before each batch is sent, its fee is added to the run's total. If the total would pass `--max-fee-xlm` (default 25), the keeper stops unsent and exits 1. A dry run warns when a real run would hit the cap. The cost of a full run depends on how many days it adds, so run `--dry-run` first and set the cap above its estimate. On 2026-12-03 the dry run put the whole testnet registry to 90 days at 55 XLM. On 2026-12-07 the real run over both contracts to 120 days bid 122.3 XLM and used `--max-fee-xlm 130`.
- **Unconfirmed.** A transaction that is still not in a ledger after about 30 polls is reported as `unconfirmed, check <hash>`, not as failed. The keeper stops there; look the hash up before running again.

Exit codes:

| Code | Meaning |
|---|---|
| 0 | done |
| 1 | a batch failed, was unconfirmed or hit the fee cap, or the run hit an error (RPC or stellar.expert unreachable; the stellar.expert case suggests `--no-expert`) |
| 2 | usage or configuration error: bad flags, no secret, the public network without `--allow-mainnet`, or the RPC serving another network |
| 3 | `extend` found archived entries. The expiring ones are still extended; run `restore` for the rest |
| 4 | entries within `--alert-days` of expiry were left unextended: a dry run, the fee cap or a failed batch (DOQ-77) |

## Storage covered

| Entry | Storage | How the keeper finds it |
|---|---|---|
| Contract instance, which holds `Admin` and `Revoker` | instance (one ledger entry) | always included |
| Contract code (WASM) | code entry | read from the instance's executable |
| `Doc(doc_id)` | persistent | stellar.expert listing, `doqtri` events, `doqtri_ws` `assign`/`unassign` events, `--keys` |
| `Node(doc_id, node_id)` | persistent | stellar.expert listing, `--keys` |
| `DocWorkspace(doc_id)` | persistent | stellar.expert listing, plus a probe for every known document |
| `Workspace(workspace_id)` | persistent | stellar.expert listing, `doqtri_ws` events (including `assign`/`unassign`), followed from each `DocWorkspace` value |

Keys are built exactly as the contract stores them. A `#[contracttype]` enum variant is `ScVec[Symbol(variant), String fields...]`, and the unit tests check this against keys listed on chain.

## Key discovery

Soroban has no "list all keys" call, so the keeper combines three sources and then reads every key over RPC:

1. **stellar.expert's storage listing** (`/explorer/testnet/contract-data/<contract>`). This is the only complete index. It lists every Doc, Node, Workspace and DocWorkspace key, so it is the main source. It's the same listing `doqtri/frontend/scripts/migrate-registry.mjs` used for the migration. stellar.expert is third-party: only the keys come from it, and every TTL is read from Stellar RPC. Turn it off with `--no-expert`.
2. **Registry events over RPC.** Every `("doqtri", register|update|node[, signer])` event's value is a doc id. `doqtri_ws` `assign` and `unassign` carry `(doc_id, workspace_id, …)`, so they give both a document and a workspace. The other `doqtri_ws` events (`ws_create`, `admin_add`, `edit_rm`, `ws_xfer` and so on) start with the workspace id. RPC keeps only about 7 days of events on testnet, so this source catches recent documents only. Turn it off with `--no-events`.
3. **`--keys <file|->`**, one key per line, `-` for stdin:

   ```
   1ddab12a-1b57-49c6-8a32-558ca51deeec          # a bare token is a doc id
   doc 1ddab12a-1b57-49c6-8a32-558ca51deeec
   node 1ddab12a-1b57-49c6-8a32-558ca51deeec root
   workspace <workspace_id>
   docws <doc_id>
   xdr:<base64 LedgerKey>                        # any entry of any contract
   ```

   Separate fields with tabs if a node id contains spaces.

**Node ids** can't be discovered from chain events. The `node` event's value is only the doc id, and `Document` stores a `node_count` but no node ids. They come from the stellar.expert listing, or from a `--keys` file. The app knows each anchored note's mindmap node ids, so an export from its database can supply them. The keeper reports `N of M node keys known`, where M is the sum of `node_count` over the documents found. If N is below M, some node records are not covered.

## DoqtriSignoff

Since DOQ-77, DoqtriSignoff has its own `signoff` provider and is kept by default with the rest of the catalog. For every registry document it reads, the keeper probes `Reviewers(doc)` and `Attestations(doc, version)` for each version up to the document's current one, and it reads the `signoff` events; a probe that comes back missing is dropped. Keys-file lines: `reviewers <doc>` and `attest <doc> <version>`. The rest of this section describes the 2026-12-07 run, which used the `generic` provider.

The other providers added by DOQ-77: `market` (TemplateMarket's `Template` and `Purchase` keys from its events), `shared` (SDF's WebAuthn verifier and threshold policy: instance, code, and only the listed entries that name a Doqtri wallet) and `wallet` (a passkey wallet's instance, storage and code). See `keeper/README.md`.

The 2026-12-07 run inspected and extended DoqtriSignoff together with the registry, passed as a second contract with the `generic` provider:

```sh
REG=CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ
SIG=CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD
doqtri-keeper inspect --contract "${REG}:registry" --contract "${SIG}:generic"
```

`--contract` is repeatable, and each contract gets a key provider. With no suffix, the testnet registry gets `registry` and any other contract gets `generic`. Once `--contract` is passed, the default registry is no longer added, so name both.

In zsh, quote the argument as `"${ID}:generic"`. zsh reads `:r` and `:g` after an unquoted, unbraced variable as modifiers: `$ID:registry` becomes the id followed by `egistry`, and `$ID:generic` becomes `neric`. The keeper then gets a broken contract id.

The run found 10 DoqtriSignoff entries:

| Entry | Count | How the keeper finds it |
|---|---|---|
| Contract instance | 1 | always included |
| Contract code (WASM) | 1 | read from the instance's executable |
| `Reviewers(doc_id)` | 4 | stellar.expert listing |
| `Attestations(doc_id, version)` | 4 | stellar.expert listing |

This is what `collect` in `keeper/src/chain.mjs` does for any contract, whatever its provider:

1. It adds the instance key and reads the instance. If the executable is a WASM, it adds that code entry.
2. It adds every key stellar.expert lists for the contract, persistent or temporary. stellar.expert listed 9 for DoqtriSignoff: the 8 data entries and the instance.
3. It adds the keys parsed from `--keys`. An `xdr:` line is used as it is. The CLI turns the short forms into registry keys first (see below).
4. It reads every key over RPC, so every TTL comes from Stellar RPC.

The labels come from `describeKey` in `keeper/src/keys.mjs`. It prints a vector key whose first item is a name as `Variant(field, ...)`, so it needs to know nothing about the contract.

What `generic` doesn't do, compared with `registry`:

- No event discovery over RPC. Keys come only from stellar.expert and `xdr:` lines, so with `--no-expert` only the instance and the code are covered.
- No DocWorkspace probes and no Workspace follow-ups.
- No coverage count. The `N of M node keys known` line is printed for `registry` contracts only.
- The short forms in a `--keys` file (`doc`, `node`, `workspace`, `docws` and a bare id) build registry-shaped keys. They are built for the first `registry` contract, or for the first contract if there is none. Give DoqtriSignoff keys as `xdr:` lines.

DOQ-77 added that `signoff` provider; the short forms in a `--keys` file now also take `reviewers`, `attest`, `template` and `purchase` lines for their own contracts.

## Equivalent `stellar` CLI commands

These do the same as the keeper, one entry at a time (stellar CLI 27). `--ledgers-to-extend` is the target TTL from now, like the keeper's `--extend-to-days`. 1 day = 17280 ledgers.

```sh
export STELLAR_RPC_URL=https://soroban-testnet.stellar.org
export STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
ID=CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ

# Read one entry (value and live-until). --key-xdr is the ScVal key, here Doc("1ddab12a-1b57-49c6-8a32-558ca51deeec")
stellar contract read --id $ID --durability persistent --output json \
  --key-xdr AAAAEAAAAAEAAAACAAAADwAAAANEb2MAAAAADgAAACQxZGRhYjEyYS0xYjU3LTQ5YzYtOGEzMi01NThjYTUxZGVlZWM=

# Extend one data entry, the instance (no key), or the code
stellar contract extend --id $ID --key-xdr <ScVal base64> --durability persistent --ledgers-to-extend 1555200 --source-account <key>
stellar contract extend --id $ID --ledgers-to-extend 1555200 --source-account <key>
stellar contract extend --wasm-hash <hex hash> --ledgers-to-extend 1555200 --source-account <key>

# Restore an archived entry
stellar contract restore --id $ID --key-xdr <ScVal base64> --durability persistent --source-account <key>
```

Replace each value in angle brackets with your own before running a command. The verifier guide has the same commands with the keys for DoqtriSignoff: [packages/stellar-verify/README.md](../../packages/stellar-verify/README.md#keep-a-record-live-by-hand).

To get the ScVal for a key, run this in `keeper/`:

```sh
node -e 'import("./src/keys.mjs").then(k => console.log(k.registry.node(k.REGISTRY_TESTNET, "<doc>", "<node>").contractData().key().toXDR("base64")))'
```

## Limitations

- **Temporary entries can't be restored.** Once archived they are deleted. The registry has none today; the keeper reports any it meets as cannot restore.
- **Event retention is about 7 days on testnet**, so events alone miss older documents. Full coverage relies on the stellar.expert listing or a `--keys` export.
- **Someone has to pay the fees.** Rent scales with entry size and with how many ledgers are added. On testnet, on 2026-12-03, the dry run below put extending all 1,098 entries to 90 days (19 to 45 days added each) at **55.1 XLM**. The batch with the WASM code entry was 17 XLM of that, so that run needs `--max-fee-xlm 60`. The 2026-12-07 run, to 120 days over both contracts, bid 122.3 XLM and was charged 106.3 XLM. Mainnet costs would differ, and mainnet is out of scope.
- An entry that is `missing` was never written, was deleted, or is no longer served by the RPC. The keeper doesn't guess which. `restore` lists these entries as unrestorable ("not served by RPC") instead of sending them.
- Extend can only raise a TTL. The network caps it at the maximum entry TTL, so a very large `--extend-to-days` fails simulation.

## Live testnet run (2026-12-03)

The operator was a throwaway account funded by Friendbot for this run (`GD7DTQ7Z7WF2U2KNWO4JKIBNFDN3KCV7BK2JFYGOR4ARYTVPRSTIVSDB`). It is not a Doqtri key, not the contract admin and not a document owner.

**inspect** (ledger 6048504): stellar.expert listed 1,099 storage entries for the registry, and the code entry made 1,100. They were 740 `Doc`, 310 `Node`, 16 `Workspace`, 32 `DocWorkspace`, the instance and the code. All 1,100 were live:

- Data entries had 45 to 71 days left. The 390 entries with the least left (45 days, about 17 January 2027) match the 2026-10-19 migration's 90-day extension.
- The instance and code had 56 days left (live until ledger 7016788).
- Coverage was 310 of 310 node keys known.
- RPC events named no documents, because the registry had no events in the RPC's 7-day window.

**extend --dry-run**:

- With the default 30-day threshold, nothing was selected and all 1,100 were skipped as above threshold.
- With `--threshold-days 75 --extend-to-days 90`, 1,098 were selected, in 55 batches of up to 20. All simulated, with an estimated resource fee of 55.1072 XLM.

**extend** (real, forced threshold), for the public doc `1ddab12a-1b57-49c6-8a32-558ca51deeec` and its `root` node:

```sh
doqtri-keeper extend --no-expert --keys keys.txt --threshold-days 50 --extend-to-days 100 --secret-file <outside repo>
```

- Transaction [`497b342d242dc01d1e61c47cc053611e14e2a8e4ba72af909f802df1a9a83207`](https://stellar.expert/explorer/testnet/tx/497b342d242dc01d1e61c47cc053611e14e2a8e4ba72af909f802df1a9a83207), ledger 6048525, successful, fee charged 0.1023 XLM.
- `Doc(1ddab12a-…)` went from live until ledger 6826038 to 7776525, and `Node(1ddab12a-…, root)` from 6826042 to 7776525: 45 days to 100.
- The instance and code (56 days) were above the threshold, so they were skipped.

**restore** (real). The registry has nothing archived, so the test used the previous registry, `CCB5DFZRFFDCIBV5H5KWO6UCVN4ZXIPUSXONMBA6HVF433SPO7YEWMSB`. Its documents were copied to v2, and it had 286 archived entries out of 310, its instance and code among them.

```sh
doqtri-keeper restore --contract CCB5DFZRFFDCIBV5H5KWO6UCVN4ZXIPUSXONMBA6HVF433SPO7YEWMSB:generic --no-expert --keys old-keys.txt   # old-keys.txt: "doc paolo-cruz-plan"
```

- The dry run planned 3 entries (instance, code, `Doc(paolo-cruz-plan)`) at an estimated 1.2574 XLM.
- Transaction [`b944d5722fd9edaf70a9bbb8cab51e3e7c79fa07b03e5005e0d9ea83215c6e62`](https://stellar.expert/explorer/testnet/tx/b944d5722fd9edaf70a9bbb8cab51e3e7c79fa07b03e5005e0d9ea83215c6e62), ledger 6048537, successful, fee charged 1.0934 XLM.
- All three went from archived (live-until 0) to live until ledger 6169496, about 7 days, the testnet minimum. They archive again after that, which is harmless for a superseded contract.
- The restore of a temporary entry is covered by unit tests only, because neither registry has temporary entries.

## Live testnet run (2026-12-07)

This run covered both contracts: the registry with the `registry` provider and DoqtriSignoff with the `generic` provider. The operator was `GATIH76SLMO4USROC7KTUCNMBTBRSTGBVHCMNXLGEZRK4CKEFP5SLM2X`, Doqtri's testnet deployer account. It is the account that deployed DoqtriSignoff (see [signoff/DEPLOYMENTS.md](../../signoff/DEPLOYMENTS.md)). Its secret was kept outside the repo. All times below are UTC on 2026-12-07.

**The threshold was forced.** With the default 30-day threshold nothing would have been selected, because the entries closest to expiry still had 41 days left. The run used `--threshold-days 100 --extend-to-days 120` on purpose, for two reasons: to exercise the keeper across both contracts, and to push the January 2027 expiry out.

**inspect** (ledger 6117556, 02:43:49): stellar.expert listed 1,120 storage entries for the registry and 9 for DoqtriSignoff, and the two code entries made 1,131. All 1,131 were live:

- Registry, 1,121 entries: 750 `Doc`, 317 `Node`, 18 `Workspace`, 34 `DocWorkspace`, the instance and the code.
- DoqtriSignoff, 10 entries: 4 `Reviewers`, 4 `Attestations`, the instance and the code.
- Registry data entries had 41 to 96 days left. The 388 entries with the least left (205 `Doc` and 183 `Node`) had 41.0 days, live until ledgers 6825472 to 6826111, about 17 January 2027. That matches the 390 of the 2026-12-03 inspect, less the two extended that day. Those two had the most left, 96 days (live until ledger 7776525).
- The registry instance and code had 52 days left (live until ledger 7016788).
- DoqtriSignoff entries had 86.2 to 89.4 days left. Its instance and code had 86.2 (live until ledger 7607628).
- Coverage was 750 documents and 317 of 317 node keys known.
- RPC events named no documents and no workspaces.

**extend --dry-run** (ledger 6117561), with `--threshold-days 100 --extend-to-days 120 --max-fee-xlm 80`:

- All 1,131 entries were selected, in 57 batches: 56 of 20 and one of 11.
- All simulated, with an estimated resource fee of 122.2707 XLM (1,222,706,941 stroops, rounded to four decimals).
- The keeper warned that a real run would stop at the 80 XLM cap, so the real run used `--max-fee-xlm 130`.

**extend** (real, forced threshold):

```sh
REG=CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ
SIG=CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD
doqtri-keeper extend --contract "${REG}:registry" --contract "${SIG}:generic" \
  --threshold-days 100 --extend-to-days 120 --max-fee-xlm 130 \
  --secret-file <outside repo> --json report.json
```

- 57 transactions, one per ledger, in ledgers 6117609 to 6117665, from 02:48:14 to 02:52:54. Horizon shows all 57 as successful. Each is one `extend_footprint_ttl` operation with `extend_to` 2073600, which is 120 days.
- 1,131 entries extended, 0 skipped, 0 failed, 0 unconfirmed.
- Fees charged: 106.3325 XLM (1,063,324,988 stroops). This is the sum of Horizon's `fee_charged`, and it is what the operator paid.
- Fees bid: 122.3045 XLM (1,223,045,152 stroops). This is the report's `feeStroops`, the sum of the fee each transaction was submitted with. It equals the sum of Horizon's `max_fee`. The fee cap counts this figure, not the fee charged. Both XLM totals are rounded to four decimals.
- The first batch held the registry instance and code. It bid 34.5474 XLM and was charged 30.0409 XLM. The last batch held one registry `Doc` and all 10 DoqtriSignoff entries. It bid 8.4651 XLM and was charged 7.3606 XLM.

**After** (`extend --dry-run` with the same flags, ledger 6117670, 02:53:19):

- All 1,131 entries were live with 120 days left. Nothing was selected and all 1,131 were skipped as above threshold.
- Registry entries were live until ledgers 8191209 to 8191265. All 10 DoqtriSignoff entries were live until ledger 8191265. Each is the ledger of its transaction plus 2,073,600.
- At 17,280 ledgers per day that is 120 days after the transactions, so about 6 April 2027. The date is approximate, because it assumes a ledger every 5 seconds.

**extend again** (real, the same command, ledger 6118082, 03:27:39): nothing was selected. All 1,131 entries were skipped as above threshold. No transaction was sent and no fee was paid.

**Transactions on record.** There are 58 TTL-extension transactions on record: one on 2026-12-03 from the unrelated throwaway account, and 57 on 2026-12-07 from Doqtri's deployer account. The 2026-12-03 restore transaction is a `RestoreFootprint`, so it is not counted.

Evidence:

- [evidence/keeper-extend-2026-12-07.md](evidence/keeper-extend-2026-12-07.md): all 57 transactions with their ledgers and fees charged.
- [evidence/keeper-extend-2026-12-07.json](evidence/keeper-extend-2026-12-07.json): the keeper's report of the real run.
- [evidence/keeper-extend-repeat-2026-12-07.json](evidence/keeper-extend-repeat-2026-12-07.json): the keeper's report of the repeat run.
- [evidence/keeper-inspect-2026-12-07.json](evidence/keeper-inspect-2026-12-07.json): the report of the `inspect` before the run.
- [evidence/keeper-extend-dryrun-2026-12-07.json](evidence/keeper-extend-dryrun-2026-12-07.json): the report of the dry run before it, with the estimate.
- [evidence/keeper-extend-dryrun-after-2026-12-07.json](evidence/keeper-extend-dryrun-after-2026-12-07.json): the report of the dry run after it.

The JSON files have `rows` and `plan.selected` removed. The entry counts per kind, the days-left figures and the live-until ledgers above were computed from those rows. `doqtri-keeper inspect --json` reproduces the per-entry rows for the current ledger.
