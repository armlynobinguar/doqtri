# DoqtriSignoff

A Soroban contract for reviewer sign-off on anchored documents. A document's
owner names reviewers by Stellar address. A listed reviewer then signs a
write-once attestation that accepts one anchored version of the document.

DoqtriSignoff reads the DoqtriRegistry's `get_document` and nothing else. It
never calls a function that writes to the registry. Its only registry client
(`Registry` in `src/lib.rs`) declares that one read, so no writing function can
be reached from this code.

**No admin, no upgrade, no import.** The contract has no admin key, no
`upgrade` entrypoint and no import or migration entrypoint. Once it is
deployed, nobody, Doqtri included, can change its code, change or delete a
recorded attestation, or sign as a reviewer without that reviewer's key. The
registry id is set once by the constructor and can't be changed. Who may name
reviewers follows the registry, though: see [Trust](#trust).

MIT licensed, like the rest of this repository.

## Entrypoints

| Entrypoint | Signed by | Does |
| --- | --- | --- |
| `__constructor(registry: Address)` | deployer | Binds the contract to one DoqtriRegistry, for good |
| `registry() -> Address` | anyone | The registry it reads |
| `add_reviewer(doc_id: String, reviewer: Address) -> Result<(), Error>` | document owner | Adds `reviewer`, recording who named them and when |
| `remove_reviewer(doc_id: String, reviewer: Address) -> Result<(), Error>` | document owner | Removes `reviewer`; their past attestations stay |
| `get_reviewers(doc_id: String) -> Vec<Reviewer>` | anyone | Current reviewers, in the order they were named |
| `attest(doc_id: String, version: u32, reviewer: Address, note_hash: BytesN<32>) -> Result<(), Error>` | `reviewer` | Records the reviewer's acceptance of `version` |
| `get_attestations(doc_id: String, version: u32) -> Vec<Attestation>` | anyone | Every attestation on one version, in signing order |
| `get_attestation(doc_id: String, version: u32, reviewer: Address) -> Option<Attestation>` | anyone | One reviewer's attestation of one version |

```rust
pub struct Reviewer {
    pub reviewer: Address,
    pub added_by: Address,  // the owner who signed add_reviewer
    pub added_at: u64,      // ledger timestamp (Unix seconds)
    pub added_ledger: u32,  // ledger sequence
}

pub struct Attestation {
    pub version: u32,                     // the registry's u32 document version
    pub reviewer: Address,
    pub note_hash: BytesN<32>,            // hash of the reviewer's note, kept off-chain
    pub content_hash: Option<BytesN<32>>, // see below
    pub ledger: u32,                      // ledger sequence when signed
    pub timestamp: u64,                   // ledger timestamp when signed
}
```

`content_hash` is the registry's content hash for the document, copied when
the attested version is the registry's current version at signing. For an
older version it is `None`. The registry keeps only the latest hash, so the
contract has no hash for an earlier version to copy. An auditor matches an
older version to its hash from the registry's history (its events and
transactions).

The getters return an empty list (or `None`) when nothing is recorded. They
don't call the registry.

## Auth rules

- **Reviewer changes** are signed by the `owner` that the registry's
  `get_document(doc_id)` returns at the time of the call. For a document
  assigned to a workspace, `get_document` returns the **workspace's owner**,
  not the owner stored on the document. So the workspace owner names and
  removes reviewers for workspace documents. The document's original owner
  can't, unless they also own the workspace. When a workspace changes owner,
  the new owner takes over this right and the old owner loses it.
- **Attestations** are signed by the reviewer named in the call. The reviewer
  must be on the document's list at that moment.
- Owners and reviewers can be classic `G…` accounts or smart-wallet `C…`
  contract accounts. Both go through `require_auth`. A contract account
  answers through its own `__check_auth`.

## Trust

The right to name and remove reviewers follows the registry's answer for
`owner`. Anyone who can change that answer can name reviewers:

- a workspace transfer (`transfer_workspace`) hands it to the new workspace
  owner;
- the registry's admin can reassign a workspace's owner with
  `admin_reassign_owner`, or change the registry's code with `upgrade`.

None of these can sign as a reviewer, and nothing can change or delete an
attestation once it is recorded. A wrongly named reviewer can still sign,
but their attestation shows who named them and when (`added_by`, `added_at`).

## Rules

- **Duplicate add is an error** (`ReviewerExists`), not a no-op. The first
  `added_by` and `added_at` stay as recorded.
- Removing an address that is not on the list is an error (`NotReviewer`).
- Removing a reviewer never deletes their attestations. A removed reviewer
  can't sign new ones. If they are named again, they get a new `Reviewer`
  record, but they still can't attest a version they already attested.
- `version` must be at least 1 and at most the registry's current version for
  the document. A missing document gives `DocumentNotFound`.
- Attestations are **write-once** per (doc_id, version, reviewer). A second
  `attest` for the same three gives `AlreadyAttested`, and the first record is
  kept. The same reviewer can attest any number of other versions.
- The registry's document is decoded as a map. Only `owner`, `version` and
  `content_hash` are read, so a registry upgrade that adds fields doesn't
  break this contract. A missing `owner` or `version` aborts the call.

## Storage and limits

| Key | Storage | Value | Limit |
| --- | --- | --- | --- |
| `Registry` | instance | registry contract id | set once |
| `Reviewers(doc_id)` | persistent | `Vec<Reviewer>` | `MAX_REVIEWERS` = 20 per document |
| `Attestations(doc_id, version)` | persistent | `Vec<Attestation>`, signing order, each record written once | `MAX_ATTESTATIONS_PER_VERSION` = 50 per version |

There is no cap per document: each version has its own entry. Write-once
rules out a reviewer appearing twice in one version. Removing reviewers and
naming new ones could still grow a version past 20, so it is capped at 50. A
51st attestation of one version gives `TooManyAttestations`.
`get_attestations` is a single read of that entry. `get_attestation` and the
write-once check scan it. At 50 records the entry is about 11.6 KB of XDR
(measured: about 230 bytes per record). The contract can't be upgraded, so
these limits are permanent.

**TTL.** Every write extends the written entries and the contract instance
with threshold 30 days and extend-to 90 days (`DAY_IN_LEDGERS` = 17280), as
the registry does. `attest` also extends the document's reviewer list, since
it relies on it. A version's attestation entry is only written when someone
attests that version. Like every entry nobody writes for 90 days, it then
needs an external `extend` to stay live, the same as registry entries.

## Events

Topics are `("signoff", action, doc_id)`. The registry's first topics are
`"doqtri"` and `"doqtri_ws"`, so an indexer can tell the three apart, and can
filter on a document.

| Topics | Value |
| --- | --- |
| `("signoff", "add", doc_id: String)` | `(reviewer: Address, owner: Address)` |
| `("signoff", "remove", doc_id: String)` | `(reviewer: Address, owner: Address)` |
| `("signoff", "attest", doc_id: String)` | `(version: u32, reviewer: Address, note_hash: BytesN<32>)` |

## Errors

| Code | Error | When |
| -: | --- | --- |
| 1 | `DocumentNotFound` | The registry has no such document (registry error #2) |
| 2 | `NotReviewer` | `remove_reviewer` or `attest` for an address not on the list |
| 3 | `ReviewerExists` | `add_reviewer` for an address already on the list |
| 4 | `TooManyReviewers` | The list already has 20 reviewers |
| 5 | `InvalidVersion` | `attest` with version 0 or above the current version |
| 6 | `AlreadyAttested` | This reviewer already attested this version |
| 7 | `TooManyAttestations` | This version already has 50 attestations |

A missing signature fails in the host's auth check, not with one of these
codes. Any other registry error aborts the call; it is not passed through.

## Build and test

```bash
cargo test -p doqtri-signoff
cd signoff && stellar contract build
# -> target/wasm32v1-none/release/doqtri_signoff.wasm
```

The tests run against `fixtures/doqtri_registry.wasm`. That file is `contract/`
built from main, and it is byte for byte the registry WASM deployed on testnet
(sha256 `ac258c87…d82c`) when built with stellar CLI 27. A test checks that
hash. CI does not rebuild and compare: its CLI produces different bytes from
the same source. The tests cover
the workspace-owner rule and workspace transfer, `G…` and `C…` signers, a stub
registry with an extra document field, and a full flow that leaves every
registry ledger entry unchanged.

Deployment is a separate step and is not part of this crate. Each deployment
is bound to one registry and can't be changed, so mainnet needs its own
DoqtriSignoff deployment, bound to the final mainnet registry. The testnet
deployment (contract id, WASM hash, transactions, toolchain) is recorded in
[DEPLOYMENTS.md](DEPLOYMENTS.md).
