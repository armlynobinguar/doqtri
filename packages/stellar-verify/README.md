# `@usedoqtri/stellar-verify`

Check a Doqtri record on Stellar testnet without trusting Doqtri's website or
database (the RPC is still trusted: see below). It reads the DoqtriRegistry and
DoqtriSignoff contracts through Soroban RPC simulation and `getTransaction`, so
it needs no key and pays no fee.

v0.1: the library (`verifyFile`, `verifyDocument`, `verifyBundle`,
`verifyAttestation`) and the `doqtri-verify` command. Testnet only. MIT licensed.
Node 22.18 or later.

## Try it on real records

```sh
# A note anchored on testnet: the file below hashes to its v1
curl -sO https://raw.githubusercontent.com/armlynobinguar/doqtri/main/packages/stellar-verify/test/fixtures/doq64-fixture.md
npx @usedoqtri/stellar-verify file doq64-fixture.md doq64-verify-202612031656

# A reviewer's sign-off of that version, and someone who never signed
npx @usedoqtri/stellar-verify attestation doq64-verify-202612031656 1 GBQVM6Z4UC4TZ6OSILYA53NCMKAJWFW64MP6W6F5NYCUZP7Z3BVJK4A6
npx @usedoqtri/stellar-verify attestation doq64-verify-202612031656 1 GCTXTWBZULSU6I5MUHRZOP2DQCMI76C2K5MUHLS3MCWJYWNBEWIDI3XE

# A bundle downloaded with "Export bundle" on a Doqtri audit page (/d/<docId>)
npx @usedoqtri/stellar-verify bundle 7f290b08-f512-46bc-80b7-46644fe8a23d-v2.doqtri-bundle.json --file note.md

# A bundle and its file kept in this repository, then a copy of the file with one change
B=https://raw.githubusercontent.com/armlynobinguar/doqtri/main/docs/sprint-2/evidence/e2e-20261207T063551
curl -sO $B/doq68-20261207T063551-a-v3.doqtri-bundle.json -O $B/doq68-20261207T063551-a-v3.md -O $B/doq68-20261207T063551-a-v3.tampered.md
npx @usedoqtri/stellar-verify bundle doq68-20261207T063551-a-v3.doqtri-bundle.json --file doq68-20261207T063551-a-v3.md
npx @usedoqtri/stellar-verify file doq68-20261207T063551-a-v3.tampered.md doq68-20261207T063551-a
```

Each prints JSON with `"result"`: `match`, `mismatch` or `unavailable`. The last one is
`mismatch`, with exit code 1. The bundle check also prints a `"transaction"` result of
its own. Public RPC keeps a transaction for about 7 days. After that, the bundle of a
current version still prints `"result": "match"` from the registry, while its
`"transaction"` result turns `unavailable`.

To check your own note, get two files from the app. **Export bundle** on the note's audit
page (`/d/<docId>`) downloads `<docId>-v<N>.doqtri-bundle.json`. **Anchored .md** in the
note's ship panel downloads the exact text whose hash is on-chain.

```ts
import { verifyAttestation, verifyBundle, verifyDocument, verifyFile } from "@usedoqtri/stellar-verify";

const f = await verifyFile("note.md", "7f290b08-f512-46bc-80b7-46644fe8a23d"); // a path or the bytes
f.result;   // "match" | "mismatch" | "unavailable"
f.reasons;  // why, in plain words
f.document; // the registry's record: version, sha256, owner, updatedAt

const d = await verifyDocument("7f290b08-f512-46bc-80b7-46644fe8a23d", { expected: { version: 2 } });
const b = await verifyBundle(bundleJson, { file: "note.md" });           // object or JSON text
const a = await verifyAttestation("7f290b08-f512-46bc-80b7-46644fe8a23d", 2, "G…");
```

## Command line

| Command | Checks |
| --- | --- |
| `file <path> <docId>` | `verifyFile`: the file hashes to the document's **current** anchored SHA-256 |
| `document <docId> [--hash <sha256>] [--version <n>]` | `verifyDocument`: the document is anchored, at this hash and version when given |
| `bundle <bundle.json> [--file <path>]` | `verifyBundle`: the bundle's network and contracts are the trusted ones, then its hash, version, transaction and ledger against the chain; `--file` also checks the file hashes to the bundle |
| `attestation <docId> <version> <reviewer>` | `verifyAttestation`: the reviewer signed a DoqtriSignoff attestation of that version |

Every command takes `--rpc-url <url>`, `--network testnet`, and overrides for
what is trusted: `--registry <C…>`, `--signoff <C…>` and
`--network-passphrase <p>`. Without them the testnet deployments below are used.

| Exit | Meaning |
| --- | --- |
| 0 | `match` |
| 1 | `mismatch` |
| 2 | Usage error or refused input: bad arguments, a malformed bundle, or a bundle or RPC for another network or contract. Prints `{ "result": "error", "error": { "code", "message" } }` |
| 3 | `unavailable` |
| 4 | An unexpected internal error, a bug in `doqtri-verify`: `{ "result": "error", "error": { "code": "INTERNAL", ... } }` |

## Results

- **`match`**: the chain confirms the claim.
- **`mismatch`**: the chain contradicts it. A changed byte, a document that was
  never anchored, a bundle whose hash, version, transaction or ledger disagree with
  the chain, a failed transaction, or no attestation by that reviewer (the reasons
  say whether the reviewer is on the document's reviewer list at all).
- **`unavailable`**: the chain can't say right now. The RPC is down, a ledger entry
  the read needs is archived (restore it and retry: see
  [Keep a record live by hand](#keep-a-record-live-by-hand)), or
  there isn't enough data: an older version whose transaction is past the RPC's
  retention window, or a bundle for an older version with no transaction.

## What each check means

**Hashing.** SHA-256 over the file's raw bytes, exactly as the Doqtri app hashes a
note before anchoring it (`doqtri/frontend/lib/stellar/hash.ts`): the note's
markdown as UTF-8, no BOM added, no newline or Unicode normalisation. "Anchored .md"
in the app's ship panel writes those bytes. The app's tests check this package's
hash against the app's own function (`lib/stellar/hash-parity.test.ts`).

**`verifyFile` and `verifyDocument`** read the registry's `get_document`. The
registry keeps only the latest version's hash, so a file is checked against the
current version. A file of an older version comes back `mismatch` with a reason
saying so: check it with that version's bundle instead.

**`verifyBundle`** checks a `doqtri-bundle/v1` file ([`schema.json`](schema.json)).
Every value in it is a claim:

1. Its `network_passphrase`, `registry_contract_id` and `signoff_contract_id` must
   equal the configured ones, and the RPC must serve that network. Otherwise the
   bundle is refused (`WRONG_NETWORK`, `WRONG_CONTRACT`); its contract ids are never
   the ones read.
2. If its `version` is the current one, `get_document`'s hash must equal its
   `sha256`. This holds for as long as the registry entry lives.
3. If it names a `tx_hash`, `getTransaction` must show a successful registry write
   (`register_document`, `update_document`, `anchor`, or their `_as` forms, directly
   or through Doqtri's FeeForwarder) of this document and hash, returning this
   version, in this `ledger`. For an older version, this is the only evidence:
   public RPC keeps about **7 days** of transactions (120,960 ledgers on testnet), so
   after that an older version's bundle is `unavailable`, not `match`. The current
   version still matches on the registry.

**`verifyAttestation`** reads DoqtriSignoff's `get_attestation`, after checking
that the contract is bound to the trusted registry (`registry()`). A match returns
the attestation: note hash, the registry's content hash at signing (null for an
older version), ledger and time. With none, it reads `get_reviewers` to say
whether the reviewer is listed.

## The bundle

```json
{
  "format": "doqtri-bundle/v1",
  "doc_id": "7f290b08-f512-46bc-80b7-46644fe8a23d",
  "version": 2,
  "sha256": "b770a8c46c6ab2ac2e901435aa612ae6347e778aad696d475ff1197d429ff104",
  "tx_hash": "25bf1b3470d6f489cd256bab7c98745e244fa0d0cc0764ae3923f404fe8275b6",
  "ledger": 6050639,
  "network_passphrase": "Test SDF Network ; September 2015",
  "registry_contract_id": "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ",
  "signoff_contract_id": "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD",
  "exported_at": "2026-12-03T09:03:25.147Z"
}
```

| Field | Meaning |
| --- | --- |
| `format` | Always `doqtri-bundle/v1` |
| `doc_id` | The id the registry knows the note by |
| `version` | The anchored version |
| `sha256` | Lowercase hex SHA-256 of that version's bytes |
| `tx_hash`, `ledger` | The transaction that anchored the version and its ledger, or `null` when the page could not read its history |
| `network_passphrase` | The Stellar network |
| `registry_contract_id`, `signoff_contract_id` | The DoqtriRegistry and DoqtriSignoff the exporting app reads (`signoff_contract_id` may be `null`) |
| `exported_at` | Informational; optional and never checked |

No other field is allowed. The JSON Schema ships in the package as
`@usedoqtri/stellar-verify/schema.json`; `validateBundle` checks the same rules.

## Which contracts

| | Testnet |
| --- | --- |
| Network passphrase | `Test SDF Network ; September 2015` |
| RPC | `https://soroban-testnet.stellar.org` |
| DoqtriRegistry | `CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ` |
| DoqtriSignoff | `CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD` ([`signoff/DEPLOYMENTS.md`](../../signoff/DEPLOYMENTS.md)) |
| FeeForwarder | `CCBBXJSS7DUT34QDJOMZLAYMYOT4Q73NUSY573G4STXFUBSYXDKUBUHV` (only its `forward` calls count as registry writes) |

Calls are encoded and results decoded with the contracts' specs from the
generated bindings (`src/spec.ts`, kept equal to `doqtri/frontend/lib/bindings`
by a test).

## What you still trust

The RPC. Simulation and `getTransaction` answers aren't signed, so an RPC you don't
trust can answer anything, including the network passphrase. The default is the
public testnet RPC; pass `--rpc-url` to use your own node. The CLI warns about a
plain `http://` URL to anything but localhost.

The registry's admin can upgrade it. The verifier pins contract ids, not WASM
hashes, so it reads whatever code the registry runs.

## Keep a record live by hand

A record can be checked only while its ledger entries are live. Every Soroban entry
has a time to live (TTL). When it runs out the entry is archived, and the verifier
answers `unavailable` until someone restores it. Extending and restoring are
permissionless: any funded account can pay for them. It doesn't have to be Doqtri,
the contract's deployer or the document's owner.

[`doqtri-keeper`](../../keeper) does this for every entry in batches. Its runbook is
[docs/sprint-2/keeper.md](../../docs/sprint-2/keeper.md). The `stellar` CLI does the
same job one entry at a time. The commands below were checked against stellar CLI
27.0.0.

The entries behind one document:

| Contract | Entry | Key, as JSON |
| --- | --- | --- |
| DoqtriRegistry | The document: owner, version, hash | `{"vec":[{"symbol":"Doc"},{"string":"<docId>"}]}` |
| DoqtriRegistry | One node's status | `{"vec":[{"symbol":"Node"},{"string":"<docId>"},{"string":"<nodeId>"}]}` |
| DoqtriSignoff | The reviewer list | `{"vec":[{"symbol":"Reviewers"},{"string":"<docId>"}]}` |
| DoqtriSignoff | One version's attestations | `{"vec":[{"symbol":"Attestations"},{"string":"<docId>"},{"u32":<version>}]}` |
| Either | The contract instance | no key |
| Either | The contract code | its WASM hash |

A document in a workspace also has `DocWorkspace` and `Workspace` entries on the
registry. The runbook lists them. Replace each value in angle brackets, in the table
and in the commands below, with your own.

```sh
export STELLAR_RPC_URL=https://soroban-testnet.stellar.org
export STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
REG=CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ
SIG=CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD

# Encode a key. This one is a public test document.
KEY=$(echo '{"vec":[{"symbol":"Doc"},{"string":"1ddab12a-1b57-49c6-8a32-558ca51deeec"}]}' | stellar xdr encode --type ScVal)

# Read the entry. Free, no account. The last number printed is the ledger it lives until.
stellar contract read --id $REG --key-xdr "$KEY" --durability persistent --output json

# Read a contract's instance. It names the WASM hash of its code.
stellar contract read --id $SIG --output json
```

Extending and restoring send a transaction, so they need a funded account and cost a
fee. `stellar keys generate me --network testnet --fund` makes a funded testnet
identity called `me`.

```sh
# Extend a data entry to 90 days from now. One day is 17,280 ledgers.
stellar contract extend --id $REG --key-xdr "$KEY" --durability persistent --ledgers-to-extend 1555200 --source-account me

# Extend a contract's instance (no key), then its code
stellar contract extend --id $SIG --ledgers-to-extend 1555200 --source-account me
stellar contract extend --wasm-hash <hash from the instance> --ledgers-to-extend 1555200 --source-account me

# Restore an archived entry, then extend it. A restored entry gets only the network's
# minimum TTL, about 7 days on testnet.
stellar contract restore --id $REG --key-xdr "$KEY" --durability persistent --source-account me
```

`--ledgers-to-extend` is the TTL the entry should have counted from now, not a number
added to what it has. An entry that already has more is left as it is. Add
`--build-only` to any of these to print the transaction without signing or sending
it.

Limits: an archived temporary entry can't be restored. Neither contract has
temporary entries. The network caps how long an entry can live, so a very large
`--ledgers-to-extend` is refused.

## Develop

```sh
cd packages/stellar-verify && npm ci
npm test                    # fake RPC over HTTP, no network
DOQTRI_LIVE=1 npm test      # also against testnet
npm run typecheck && npm run build
```
