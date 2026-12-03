# TTL keeper runbook (WP-4.8)

`keeper/` is an MIT-licensed CLI that keeps DoqtriRegistry's contract storage live on Stellar. It inspects TTLs, extends entries that are close to expiring, and restores archived ones. Extending and restoring are permissionless on Soroban, so any funded account can run it. That account doesn't need to be the contract admin or a document owner.

Why it matters: the records migrated to registry v2 on 2026-10-19 were extended to 90 days, so the first of them expire in mid-January 2027. Writes made by the app extend only the entries they touch.

Registry (testnet): `CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ`.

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
| Contracts | `--contract C...[:registry\|generic]` (repeatable) | | the testnet registry |
| Threshold | `--threshold-days <n>` | | 30 |
| Extend to | `--extend-to-days <n>` | | 90, the contract's own `TTL_EXTEND` |
| Batch size | `--batch-size <n>` | | 20 entries per transaction |
| Fee cap | `--max-fee-xlm <n>` | | 25 XLM per run |

The public network is refused unless `--allow-mainnet` is passed. Mainnet is out of scope for WP-4.8. The keeper also asks the RPC which network it serves, and stops if that isn't the passphrase it was given.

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
- **Fee cap.** Before each batch is sent, its fee is added to the run's total. If the total would pass `--max-fee-xlm` (default 25), the keeper stops unsent and exits 1. A dry run warns when a real run would hit the cap. Extending the whole testnet registry costs about 55 XLM today, so a full run needs `--max-fee-xlm 60`.
- **Unconfirmed.** A transaction that is still not in a ledger after about 30 polls is reported as `unconfirmed, check <hash>`, not as failed. The keeper stops there; look the hash up before running again.

Exit codes:

| Code | Meaning |
|---|---|
| 0 | done |
| 1 | a batch failed, was unconfirmed or hit the fee cap, or the run hit an error (RPC or stellar.expert unreachable; the stellar.expert case suggests `--no-expert`) |
| 2 | usage or configuration error: bad flags, no secret, the public network without `--allow-mainnet`, or the RPC serving another network |
| 3 | `extend` found archived entries. The expiring ones are still extended; run `restore` for the rest |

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

## Adding DoqtriSignoff later

`--contract` is repeatable, and each contract gets a key provider:

- `registry` adds event discovery, DocWorkspace probes and Workspace follow-ups.
- `generic` covers the instance, the code, the stellar.expert listing and `xdr:` keys.

DoqtriSignoff works with `--contract <signoff id>:generic` on its first day. If it needs its own discovery, add a `signoff` provider in `keeper/src/chain.mjs#collect`, next to `registry`.

## Equivalent `stellar` CLI commands

These do the same as the keeper, one entry at a time (stellar CLI 27). `--ledgers-to-extend` is the target TTL from now, like the keeper's `--extend-to-days`. 1 day = 17280 ledgers.

```sh
NET="--rpc-url https://soroban-testnet.stellar.org --network-passphrase 'Test SDF Network ; September 2015'"
ID=CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ

# Read one entry (value and live-until). --key-xdr is the ScVal key, here Doc("gian-gabriel-pagador-plan-v2")
stellar contract read --id $ID --durability persistent --output json $NET \
  --key-xdr AAAAEAAAAAEAAAACAAAADwAAAANEb2MAAAAADgAAABxnaWFuLWdhYnJpZWwtcGFnYWRvci1wbGFuLXYy

# Extend one data entry, the instance (no key), or the code
stellar contract extend --id $ID --key-xdr <ScVal base64> --durability persistent --ledgers-to-extend 1555200 --source-account <key> $NET
stellar contract extend --id $ID --ledgers-to-extend 1555200 --source-account <key> $NET
stellar contract extend --wasm-hash <hex hash> --ledgers-to-extend 1555200 --source-account <key> $NET

# Restore an archived entry
stellar contract restore --id $ID --key-xdr <ScVal base64> --durability persistent --source-account <key> $NET
```

To get the ScVal for a key, run this in `keeper/`:

```sh
node -e 'import("./src/keys.mjs").then(k => console.log(k.registry.node(k.REGISTRY_TESTNET, "<doc>", "<node>").contractData().key().toXDR("base64")))'
```

## Limitations

- **Temporary entries can't be restored.** Once archived they are deleted. The registry has none today; the keeper reports any it meets as cannot restore.
- **Event retention is about 7 days on testnet**, so events alone miss older documents. Full coverage relies on the stellar.expert listing or a `--keys` export.
- **Someone has to pay the fees.** Rent scales with entry size and with how many ledgers are added. On testnet, on 2026-12-03, the dry run below put extending all 1,098 entries to 90 days (19 to 45 days added each) at **55.1 XLM**. The batch with the WASM code entry was 17 XLM of that, so a full run needs `--max-fee-xlm 60`. Mainnet costs would differ, and mainnet is out of scope.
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
