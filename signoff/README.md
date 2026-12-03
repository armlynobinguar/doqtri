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
deployed, nobody, Doqtri included, can change its code or its records. The
registry id is set once by the constructor and can't be changed.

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
| `get_attestations(doc_id: String) -> Vec<Attestation>` | anyone | Every attestation on the document, in signing order |
| `get_attestation(doc_id: String, version: u32, reviewer: Address) -> Option<Attestation>` | anyone | One reviewer's attestation of one version |

```rust
pub struct Reviewer {
    pub reviewer: Address,
    pub added_by: Address,  // the owner who signed add_reviewer
    pub added_at: u64,      // ledger timestamp (Unix seconds)
    pub added_ledger: u32,  // ledger sequence
}

pub struct Attestation {
    pub version: u32,          // the registry's u32 document version
    pub reviewer: Address,
    pub note_hash: BytesN<32>, // hash of the reviewer's note, kept off-chain
    pub ledger: u32,           // ledger sequence when signed
    pub timestamp: u64,        // ledger timestamp when signed
}
```

The getters return an empty list (or `None`) for a document with no
reviewers or attestations. They don't call the registry.

## Auth rules

- **Reviewer changes** are signed by the `owner` that the registry's
  `get_document(doc_id)` returns at the time of the call. For a document
  assigned to a workspace, `get_document` returns the **workspace's owner**,
  not the owner stored on the document. So the workspace owner names and
  removes reviewers for workspace documents. The document's original owner
  can't, unless they also own the workspace. When a workspace changes owner,
  the new owner takes over this right.
- **Attestations** are signed by the reviewer named in the call. The reviewer
  must be on the document's list at that moment.
- Owners and reviewers can be classic `G…` accounts or smart-wallet `C…`
  contract accounts. Both go through `require_auth`. A contract account
  answers through its own `__check_auth`.

## Rules

- **Duplicate add is an error** (`ReviewerExists`), not a no-op. The first
  `added_by` and `added_at` stay as recorded.
- Removing an address that is not on the list is an error (`NotReviewer`).
- Removing a reviewer never deletes their attestations. A removed reviewer
  can't sign new ones. If they are named again, they get a new `Reviewer`
  record.
- `version` must be at least 1 and at most the registry's current version for
  the document. A missing document gives `DocumentNotFound`.
- Attestations are **write-once** per (doc_id, version, reviewer). A second
  `attest` for the same three gives `AlreadyAttested`, and the first record is
  kept. The same reviewer can attest other versions.

## Storage and limits

| Key | Storage | Value | Limit |
| --- | --- | --- | --- |
| `Registry` | instance | registry contract id | set once |
| `Reviewers(doc_id)` | persistent | `Vec<Reviewer>` | `MAX_REVIEWERS` = 20 per document |
| `Attestations(doc_id)` | persistent | `Vec<Attestation>`, signing order | `MAX_ATTESTATIONS` = 100 per document, all versions together |

Each document's attestations are one entry. `get_attestations` reads them in a
single call, and the write-once check scans that list. At 100 records the
entry is about 21 KB of XDR (measured). Past 100, `attest` gives
`TooManyAttestations`. The contract can't be upgraded, so these limits are
permanent.

**TTL.** Every write extends the written entry and the contract instance with
threshold 30 days and extend-to 90 days (`DAY_IN_LEDGERS` = 17280), as the
registry does. `attest` also extends the document's reviewer list, since it
relies on it. Entries that nobody writes for 90 days need an external
`extend` to stay live, the same as registry entries.

## Events

The first topic is always `"signoff"`. The registry uses `"doqtri"` and
`"doqtri_ws"`, so an indexer can tell the three apart.

| Topics | Value |
| --- | --- |
| `("signoff", "add")` | `(doc_id: String, reviewer: Address, owner: Address)` |
| `("signoff", "remove")` | `(doc_id: String, reviewer: Address, owner: Address)` |
| `("signoff", "attest")` | `(doc_id: String, version: u32, reviewer: Address, note_hash: BytesN<32>)` |

## Errors

| Code | Error | When |
| -: | --- | --- |
| 1 | `DocumentNotFound` | The registry has no such document (registry error #2) |
| 2 | `NotReviewer` | `remove_reviewer` or `attest` for an address not on the list |
| 3 | `ReviewerExists` | `add_reviewer` for an address already on the list |
| 4 | `TooManyReviewers` | The list already has 20 reviewers |
| 5 | `InvalidVersion` | `attest` with version 0 or above the current version |
| 6 | `AlreadyAttested` | This reviewer already attested this version |
| 7 | `TooManyAttestations` | The document already has 100 attestations |

A missing signature fails in the host's auth check, not with one of these
codes. Any other registry failure aborts the call.

## Build and test

```bash
cargo test -p doqtri-signoff
cd signoff && stellar contract build
# -> target/wasm32v1-none/release/doqtri_signoff.wasm
```

The tests run against `fixtures/doqtri_registry.wasm`. That file is `contract/`
built from main, and it is byte for byte the registry WASM deployed on testnet
(sha256 `ac258c87…d82c`). A test checks the hash. The tests cover the
workspace-owner rule, `G…` and `C…` signers, and a full flow that leaves every
registry ledger entry unchanged.

Deployment is a separate step and is not part of this crate.
