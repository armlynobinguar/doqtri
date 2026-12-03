# Sprint 2 Week 1 gate: DoqtriRegistry reads (WP-4.8, DOQ-57)

**Result: PASS.** The deployed DoqtriRegistry on Stellar testnet answers get_document and
get_node, which give DoqtriSignoff the owner and version it needs, and its WASM hash is
recorded below. No transaction was signed or
submitted: the check used only simulations and ledger reads.

| | |
|---|---|
| Date | 2026-12-03 (02:52 UTC) |
| Network | Stellar testnet (`Test SDF Network ; September 2015`) |
| RPC | `https://soroban-testnet.stellar.org` |
| Registry contract ID | `CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ` |
| Registry WASM hash | `ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c` |
| Instance last modified in ledger | 5461228 |
| Latest ledger at the check | 6048536 |
| Document checked | `1ddab12a-1b57-49c6-8a32-558ca51deeec` |
| Node checked | `root` |

The WASM hash must be the same when the sprint ends. The end-of-sprint comparison is the
same command with the hash recorded here; it fails if the live hash differs:

```
npm run registry-gate -- --expect-wasm ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c
```

## Checks

| Check | Result | Value |
|---|---|---|
| RPC network is testnet | PASS | `Test SDF Network ; September 2015` |
| `get_document(1ddab12a-…)` succeeds | PASS | |
| owner is a G…/C… address | PASS | `GBRUEVCDORFIO2HJDZ7IDPX7T6NP7FSCHXCOKIBFMGVEDCAGFY4XNFOD` |
| version >= 1 | PASS | 2 |
| content_hash is 32 bytes | PASS | `1d473671446f42097fcc132cf22354285955de8968e8f3d351d546ed9f33f9db` |
| node_count is a u32 | PASS | 1 |
| updated_at is a u64 timestamp | PASS | 2026-10-19T02:43:17.000Z |
| a node id of the document is known | PASS | `root` |
| `get_node(1ddab12a-…, root)` succeeds | PASS | |
| node status is a NodeStatus | PASS | Verified |
| node tool / artifact_ref are strings | PASS | `doqtri-done` / `v2` |
| node updated_at is a u64 timestamp | PASS | 1792377797 |
| `get_document(<random uuid>)` fails with DocumentNotFound (#2) | PASS | `HostError: Error(Contract, #2)` |
| instance executable is a WASM hash | PASS | as above |
| WASM hash equals `--expect-wasm` | PASS | as above |

A `Document` holds no list of node ids, only `node_count`. The gate takes a node id from
stellar.expert's list of the contract's storage keys (the `Node(doc_id, node_id)` keys, as
`scripts/migrate-registry.mjs` does) and then reads that node from the contract over RPC.
`--node <id>` skips the lookup.

The script refuses to run unless both the configured passphrase and the RPC's network are
testnet.

## Command

From `doqtri/frontend`:

```
npm run registry-gate -- --expect-wasm ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c --json ../../docs/sprint-2/gate.json
```

The JSON report is committed next to this file as `gate.json`. The pure checks have unit
tests (`npx vitest run scripts/registry-gate.test.ts`):

```
 Test Files  1 passed (1)
      Tests  8 passed (8)
```

## Raw output

```
> frontend@0.1.0 registry-gate
> node scripts/registry-gate.mjs --expect-wasm ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c --json ../../docs/sprint-2/gate.json

DoqtriRegistry gate: PASS
  contract       CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ
  rpc            https://soroban-testnet.stellar.org
  wasm hash      ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c
  instance last modified in ledger 5461228; latest ledger 6048536
  PASS  RPC network is testnet: Test SDF Network ; September 2015
  PASS  get_document(1ddab12a-1b57-49c6-8a32-558ca51deeec) succeeds: ok
  PASS  document.owner is a G…/C… address: GBRUEVCDORFIO2HJDZ7IDPX7T6NP7FSCHXCOKIBFMGVEDCAGFY4XNFOD
  PASS  document.version >= 1: 2
  PASS  document.content_hash is 32 bytes: 1d473671446f42097fcc132cf22354285955de8968e8f3d351d546ed9f33f9db
  PASS  document.node_count is a u32: 1
  PASS  document.updated_at is a u64 timestamp: 2026-10-19T02:43:17.000Z
  PASS  a node id of 1ddab12a-1b57-49c6-8a32-558ca51deeec is known: root
  PASS  get_node(1ddab12a-1b57-49c6-8a32-558ca51deeec, root) succeeds: ok
  PASS  node.status is a NodeStatus: Verified
  PASS  node.tool is a string: "doqtri-done"
  PASS  node.artifact_ref is a string: "v2"
  PASS  node.updated_at is a u64 timestamp: 1792377797
  PASS  get_document(c3072abd-3efc-42e7-b44e-a1fb0761b095) fails with DocumentNotFound (#2): HostError: Error(Contract, #2)
  PASS  instance executable is a WASM hash: ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c
  PASS  wasm hash equals --expect-wasm ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c: ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c
  no transaction was signed or submitted (simulation and ledger reads only)
```

No transaction was submitted: every contract call was a `simulateTransaction` from the
SDK's null read-only account, and the instance was read with `getLedgerEntries`.
