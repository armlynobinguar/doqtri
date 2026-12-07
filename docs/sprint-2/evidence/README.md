# Doqtri Sprint 2: evidence of completion (WP-4.8)

This page collects the evidence the Statement of Work (SOW) promises in section 6.1 for each deliverable, with a link for every item that exists. Items that do not exist yet are listed under [Shortfalls](#shortfalls). Everything ran on the Stellar **testnet**. Every transaction link opens on Stellar Expert, a public block explorer, and needs no account.

Facts on this page were checked on 2026-12-07 (UTC). Where something is not met, or not met in full, the page says so. The short list is under [Shortfalls](#shortfalls).

**At a glance**

| | |
|---|---|
| Source code | [github.com/armlynobinguar/doqtri](https://github.com/armlynobinguar/doqtri), [MIT](../../../LICENSE). Contract in [`signoff/`](../../../signoff), keeper in [`keeper/`](../../../keeper), verifier in [`packages/stellar-verify/`](../../../packages/stellar-verify) |
| New contract, deployed in this sprint | DoqtriSignoff, [`CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD`](https://stellar.expert/explorer/testnet/contract/CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD) |
| Existing contract, code unchanged | DoqtriRegistry, [`CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ`](https://stellar.expert/explorer/testnet/contract/CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ). DoqtriSignoff only reads it. Its data did change in the sprint: the suite anchored documents on it (10 transactions) and the keeper extended its entries. See [Registry WASM hash](#registry-wasm-hash) |
| Scripted suite, the one final complete run | [e2e-20261207T063551.md](e2e-20261207T063551.md): 200 transactions, each linked |
| Verifier on npm | [`@usedoqtri/stellar-verify`](https://www.npmjs.com/package/@usedoqtri/stellar-verify) 0.1.0 |
| stellar.toml | <https://www.doqtri.xyz/.well-known/stellar.toml> |
| Audit page examples, no sign-in needed | <https://www.doqtri.xyz/d/764f668a-401c-4abd-8e63-fb2a810156bd>: review requested and signed off in the app on 2026-12-07. <https://www.doqtri.xyz/d/doq64-verify-202612031656>: its sign-off was made by a script, not in the app |
| Every target and its result | [Targets](#targets-sow-36) and [Core acceptance criteria](#core-acceptance-criteria-sow-41) |
| Demo video | [Demo video](#demo-video) |

## Shortfalls

Each is explained where it belongs below.

1. **Build verification.** The build workflow ran and published a release, but its WASM hash is not the deployed one, and Stellar Expert shows the contract as unverified. The deployed hash is reproduced by a local rebuild.
2. **TTL extension by an outside account.** This page records three extensions sent by accounts that are not Doqtri's deployer. That is not a full count of the chain: see the note under [Deliverable 2](#deliverable-2-the-ttl-keeper). Both accounts were made by this project's own tooling. No outside party has sent one yet.
3. **Passkey sign-in (SEP-45).** Merged on 2026-12-07 behind a flag that is off by default. Shown by a test run on a developer machine. Not yet shown on a deployed site.
4. **Fee previews.** Built and unit-tested. No recorded run compares the estimate with the fee charged, and no screenshot is in the repository.
5. **Indexer.** The version history does not read from the indexer. The audit page uses it only for sign-off transaction links. No stored row can be checked publicly. The project's own reading of its staging database on 2026-12-07 08:29 UTC, which a reader cannot check: `chain_events` held 97 registry events (50 documents, ledgers 6050636 to 6120356) and 756 DoqtriSignoff events (43 documents, ledgers 6052907 to 6120543), and both cursors stood at ledger 6121698. Production's database was not read.
6. **Wallets.** SEP-10 was run with SDK keypairs. No browser wallet is recorded as tested yet.
7. **Package name.** The SOW says `@doqtri/stellar-verify`. That npm scope was not available, so the package is `@usedoqtri/stellar-verify`.
8. **Demo video.** Its link is not on this page yet. The SOW also asks for a recording of the verifier and for the fee step to be shown. Both are planned as scenes of this video, so neither has a link yet.
9. **Request review and Sign off in the app.** Built and merged. One run in the app is on the ledger and linked under [Demo video](#demo-video). The ledger does not record which program sent a transaction, so what ties that run to the app's buttons is the demo video, which is not linked yet.

### Open until submission

- On 2026-12-14, the end of the sprint: read the registry's WASM hash again ([Registry WASM hash](#registry-wasm-hash)) and run the keeper's `inspect` again, to confirm no entry is within 30 days of expiry.
- The demo video's link.
- SEP-45 sign-in on a deployed site.
- A TTL extension sent by an outside party.

## Deliverable 1: DoqtriSignoff, the reviewer sign-off contract

What it is: a new contract where a document's owner names reviewers, and each reviewer signs a write-once acceptance of one anchored version. It reads the existing registry and never writes to it.

| Evidence (SOW 6.1) | Where to see it |
|---|---|
| Merged pull requests | [#154 contract](https://github.com/armlynobinguar/doqtri/pull/154), [#155 testnet deploy, TypeScript client, build workflow](https://github.com/armlynobinguar/doqtri/pull/155), [#156 Request review and Sign off in the app](https://github.com/armlynobinguar/doqtri/pull/156), [#164 invites and a Reviews inbox](https://github.com/armlynobinguar/doqtri/pull/164) |
| Source | [`signoff/src/lib.rs`](../../../signoff/src/lib.rs), described in [`signoff/README.md`](../../../signoff/README.md) |
| No admin and no upgrade entrypoint | [`lib.rs` lines 160 to 287](../../../signoff/src/lib.rs#L160-L287) are the contract's whole public interface: `__constructor`, `registry`, `add_reviewer`, `remove_reviewer`, `get_reviewers`, `attest`, `get_attestations`, `get_attestation`. There is no `upgrade`, no admin function and no import function. Its storage keys ([lines 58 to 68](../../../signoff/src/lib.rs#L58-L68)) are `Registry`, `Reviewers` and `Attestations`: no admin key. Its registry client ([lines 74 to 77](../../../signoff/src/lib.rs#L74-L77)) declares one read, `get_document`. The deployed code exports the same eight functions: see [Check it yourself](#check-it-yourself) |
| Test results | [CI "Contract tests" on `main`](https://github.com/armlynobinguar/doqtri/actions/runs/47774183721/job/146477521122): `doqtri-signoff` 22 passed, 0 failed. The SOW's cases in [`signoff/src/test.rs`](../../../signoff/src/test.rs): [owner](../../../signoff/src/test.rs#L117), [reviewer](../../../signoff/src/test.rs#L229), unauthorized ([non-owner](../../../signoff/src/test.rs#L176), [signing for someone else](../../../signoff/src/test.rs#L304)), [removed reviewer](../../../signoff/src/test.rs#L279), [duplicate attestation](../../../signoff/src/test.rs#L320), [missing version](../../../signoff/src/test.rs#L341) |
| The same refusals on testnet | [Refusals in the suite run](e2e-20261207T063551.md#refusals): 13 calls the contract refused, each a failed transaction. For example a [non-owner naming a reviewer](https://stellar.expert/explorer/testnet/tx/950794badc94c8599c4ac8a402e8b85234e302108c46a981f6353033244fae04), a [removed reviewer attesting](https://stellar.expert/explorer/testnet/tx/dd53613b3238b7f16765c96f183b7d2e55744968e532b62d43f12a59dc8b9de5), a [duplicate attestation](https://stellar.expert/explorer/testnet/tx/47186e9d8f2de2c6b5c5d665b568b5ebc138ec6551d5c7674ebcaa3a0e3a4971) and an [attestation of a version that does not exist](https://stellar.expert/explorer/testnet/tx/027da7c78de2dede909812f22a5b94b7152a81198f4d41612c45c07e3a234561). The explorer shows that each failed. The error text is kept by RPC for about 7 days; after that the evidence file is the record of which error it was |
| Deployment | [Contract on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD). [Upload](https://stellar.expert/explorer/testnet/tx/ed5ed050b7f0ec0cfa21264df95374c507d3793284fcc255b7cf237e505182b7) and [deploy](https://stellar.expert/explorer/testnet/tx/c1dac1c2cad28be08eef886ee917ed38db0659f9e833196bbfdb0428538adf24) transactions, 2026-12-03. Record with the toolchain: [`signoff/DEPLOYMENTS.md`](../../../signoff/DEPLOYMENTS.md) |
| Build verification | See [below](#build-verification) |
| TypeScript client | [`doqtri/frontend/lib/bindings/doqtri-signoff.ts`](../../../doqtri/frontend/lib/bindings/doqtri-signoff.ts) |
| Request review and Sign off in the app | [`reviewers-panel.tsx`](../../../doqtri/frontend/components/vault/reviewers-panel.tsx) (**Request review**) and [`reviewer-signoff.tsx`](../../../doqtri/frontend/components/audit/reviewer-signoff.tsx) (**Sign off on version N**). User guide: <https://www.doqtri.xyz/docs#signoff>. Browser test: [`signoff.chain.ts`](../../../doqtri/frontend/e2e/chain/signoff.chain.ts). It is run by hand against testnet, not in CI, and no run log is in the repository. So no run of the in-app actions is recorded here. The demo video is to cover it once linked |
| Audit page with an attestation and its transaction | <https://www.doqtri.xyz/d/doq64-verify-202612031656> opens signed out. Under **Review sign-off** it shows the reviewer, named in [this transaction](https://stellar.expert/explorer/testnet/tx/7d1a4c29cac8c880aa484ea09c02232bb61a0b7fff282154544567c19515f7e6), and the attestation, signed in [this one](https://stellar.expert/explorer/testnet/tx/d5827f1636eeb152986eb298b5858b335885df183d4aed7af95648c4635bffa4). A script sent both on 2026-12-03 at 08:56 UTC, before [#156](https://github.com/armlynobinguar/doqtri/pull/156) merged at 11:46 UTC. The app's invite route accepts only UUID document ids, and this id is not one. So this row shows the audit page, not the in-app actions |
| Registry WASM hash before and after | [Registry WASM hash](#registry-wasm-hash) |

### Build verification

| | |
|---|---|
| Deployed WASM | sha256 `99738baa94faf95cdfc7f7b373fdb21e9db76e475ad786e7872c0dc765226358`, 8785 bytes. Read from testnet on 2026-12-07 |
| Reproduced | A clean build of commit `b6f57e9c` gives the deployed hash. [`DEPLOYMENTS.md`](../../../signoff/DEPLOYMENTS.md) records it and the commands. It was repeated for this page on 2026-12-07: `git archive b6f57e9c`, then `stellar contract build` in `signoff/`, with rustc 1.96.0 and stellar CLI 27.0.0 on macOS arm64. The result was `99738baa…6358`, 8785 bytes. The contract source in `signoff/src` on `main` is the same as at that commit |
| Build workflow | [`signoff-release.yml`](../../../.github/workflows/signoff-release.yml) runs Stellar Expert's [soroban-build-workflow](https://github.com/stellar-expert/soroban-build-workflow). It [ran on 2026-12-03](https://github.com/armlynobinguar/doqtri/actions/runs/47231372323) for the tag `signoff-v0.1.0` and passed. It published [this release](https://github.com/armlynobinguar/doqtri/releases/tag/signoff-v0.1.0_signoff_doqtri-signoff_pkg0.1.0_cli28.1.0) with the WASM it built and a GitHub build attestation for that file |
| Not reproduced | The release's WASM has sha256 `5883e30f7e53470329365f6a2b67087c09dc1aa6d6699461b5b15ac6211aca9f`, 8802 bytes. **It is not the deployed hash.** [`DEPLOYMENTS.md`](../../../signoff/DEPLOYMENTS.md#build-workflow) says why: the workflow writes a `source_repo` section into the WASM, builds with `--optimize`, and uses its own stellar CLI (28.1.0) and a Linux toolchain. On 2026-12-07 Stellar Expert showed the deployed contract as unverified, and the release's WASM is not deployed on testnet |

So the link from the deployed code to its source rests on the local rebuild. It was shown on macOS arm64 only. The commands to repeat it are in [`DEPLOYMENTS.md`](../../../signoff/DEPLOYMENTS.md). It does not rest on Stellar Expert's check. The SOW makes published build information "subject to workflow compatibility". None of this is a security audit.

## Deliverable 2: the TTL keeper

What it is: a command-line tool that reads how long each contract entry has left to live, extends the ones close to expiry, and restores archived ones. Extending and restoring need no permission, so any funded account can run it.

| Evidence (SOW 6.1) | Where to see it |
|---|---|
| Merged pull requests | [#147 keeper CLI: inspect, extend, restore, dry run](https://github.com/armlynobinguar/doqtri/pull/147), [#167 record of the 2026-12-07 run over both contracts](https://github.com/armlynobinguar/doqtri/pull/167) |
| Source | [`keeper/`](../../../keeper), [MIT](../../../keeper/LICENSE) |
| Runbook | [keeper.md](../keeper.md): [storage covered](../keeper.md#storage-covered), [how keys are found](../keeper.md#key-discovery), [limitations](../keeper.md#limitations), [the same steps with the `stellar` CLI](../keeper.md#equivalent-stellar-cli-commands) |
| Report: inspected, extended, skipped, failed | [keeper-extend-2026-12-07.md](keeper-extend-2026-12-07.md), with [the keeper's own report](keeper-extend-2026-12-07.json), from which the per-entry rows were removed because they list every document id: 1,131 entries inspected on both contracts, 1,131 extended, 0 skipped, 0 failed, in 57 transactions, each linked. [Run again](keeper-extend-repeat-2026-12-07.json): nothing selected, 1,131 skipped, nothing sent. The threshold was forced to 100 days for this run; [keeper.md](../keeper.md#live-testnet-run-2026-12-07) says why |
| Who sent those 57 | Doqtri's own testnet deployer account, `GATIH76SLMO4USROC7KTUCNMBTBRSTGBVHCMNXLGEZRK4CKEFP5SLM2X` |
| Extensions from an account that is not the deployer | [`497b342d…`](https://stellar.expert/explorer/testnet/tx/497b342d242dc01d1e61c47cc053611e14e2a8e4ba72af909f802df1a9a83207) on 2026-12-03, from `GD7DTQ7Z7WF2U2KNWO4JKIBNFDN3KCV7BK2JFYGOR4ARYTVPRSTIVSDB`. [`b90035e9…`](https://stellar.expert/explorer/testnet/tx/b90035e98a3858d2a12c1ace80b0132d0e2a491e023c89027690ad6928bc86d4) and [`62c37a04…`](https://stellar.expert/explorer/testnet/tx/62c37a041eed2479b19e2b4d55ca3975f5e56af19a321c155483b43311617067) on 2026-12-07, from `GAYSXPZBAV5B4WWHBV2WYAKRMFDWDRUYZFZBLHTAPS6ZVUNRFGICMTE5`, in [the suite run](e2e-20261207T063551.md#keeper). **Counting.** This page counts only what the linked evidence records: 60 extension transactions (57 and these 3) and 1 restore. Earlier suite runs on 2026-12-07 sent 5 more extensions and 3 more restores from the same `GAYSXPZB…` account. They are on [its account page](https://stellar.expert/explorer/testnet/account/GAYSXPZBAV5B4WWHBV2WYAKRMFDWDRUYZFZBLHTAPS6ZVUNRFGICMTE5), are listed in [e2e.md](../e2e.md#runs-on-2026-12-07) and are not counted here |
| What those two accounts are | Throwaway testnet accounts. This project's tooling generated their keys and Friendbot funded them. Neither is the deployer, an admin of either contract or the owner of any document. They are not third parties: the same people ran them. They show that the keeper needs no privileged key. They do not show an outside party running it |
| An archived entry restored | [`b944d572…`](https://stellar.expert/explorer/testnet/tx/b944d5722fd9edaf70a9bbb8cab51e3e7c79fa07b03e5005e0d9ea83215c6e62) on 2026-12-03: three archived entries (the instance, the code and one document) went back to live. The current registry had nothing archived, so the test used the superseded registry. Details in [keeper.md](../keeper.md#live-testnet-run-2026-12-03). A restored entry gets about 7 days, so these archive again. **Read again** on 2026-12-07 at 08:30 UTC, ledger 6121720: all three entries were last modified in ledger 6048537, the restore's ledger, and are live until ledger 6169496. For the instance: `stellar contract read --id CCB5DFZRFFDCIBV5H5KWO6UCVN4ZXIPUSXONMBA6HVF433SPO7YEWMSB --output json --network testnet`; the last two fields it prints are those ledgers. The document entry was read the same way with `--key-xdr` and `--durability persistent`, the code entry with RPC `getLedgerEntries` |
| Unit tests | [CI "Keeper unit tests" on `main`](https://github.com/armlynobinguar/doqtri/actions/runs/47774183721/job/146477520501): 26 passed. A temporary entry cannot be restored. The tests check that the keeper reports one as unrestorable. Neither contract has temporary entries, so this is covered here only |

## Deliverable 3: the verifier, the event indexer and stellar.toml

What it is: a small npm package anyone can run to check a Doqtri record against the chain without trusting Doqtri's website; a store of contract events that outlives the RPC's 7 days; and a SEP-1 file that names Doqtri's sign-in endpoint and contracts.

| Evidence (SOW 6.1) | Where to see it |
|---|---|
| npm package and source | [npmjs.com/package/@usedoqtri/stellar-verify](https://www.npmjs.com/package/@usedoqtri/stellar-verify), version 0.1.0, MIT, published on 2026-12-07 from this repository with npm provenance ([release run](https://github.com/armlynobinguar/doqtri/actions/runs/47741465000)). Source: [`packages/stellar-verify/`](../../../packages/stellar-verify) |
| Merged pull requests | [#156 library, CLI, bundle manifest, Export bundle](https://github.com/armlynobinguar/doqtri/pull/156), [#166 published as `@usedoqtri/stellar-verify`](https://github.com/armlynobinguar/doqtri/pull/166), [#154 event indexer](https://github.com/armlynobinguar/doqtri/pull/154), [#147 stellar.toml](https://github.com/armlynobinguar/doqtri/pull/147) |
| The published package on a clean machine | [Clean-install job, passed](https://github.com/armlynobinguar/doqtri/actions/runs/47741465000/job/146374866858): installed from npm on a fresh runner, it matched an anchored file, refused the same file with one byte changed, matched an attestation and refused a reviewer who never signed. Workflow: [`release-stellar-verify.yml`](../../../.github/workflows/release-stellar-verify.yml) |
| A file, a bundle and an attestation verified; a tampered file fails | [Verifications in the suite run](e2e-20261207T063551.md#verifications): 19 checks against public RPC. 11 had to match and 8 had to fail, a tampered file and a tampered bundle among them. All 19 came back as expected |
| Bundle manifest | [`schema.json`](../../../packages/stellar-verify/schema.json), explained in [the guide](../../../packages/stellar-verify/README.md#the-bundle). A real one: [doq68-20261207T063551-a-v3.doqtri-bundle.json](e2e-20261207T063551/doq68-20261207T063551-a-v3.doqtri-bundle.json) |
| Verifier guide | [`packages/stellar-verify/README.md`](../../../packages/stellar-verify/README.md): the CLI, the bundle, and [keeping a record live by hand](../../../packages/stellar-verify/README.md#keep-a-record-live-by-hand) with `stellar contract extend` and `restore` |
| Event indexer | [indexer.md](../indexer.md): which events both contracts emit, how a run works, and [gaps and completeness](../indexer.md#gaps-and-completeness). Source: [`events-indexer.ts`](../../../doqtri/frontend/lib/stellar/events-indexer.ts), [migration](../../../doqtri/backend/migrations/20261203130000_chain_events_indexer.sql), [database tests](../../../doqtri/backend/tests/chain_events_indexer.test.sql) |
| What the indexer does not do | The audit page's sign-off section uses it for transaction links only. The version history does not read from it. It never marks DoqtriSignoff history as complete. Events older than the RPC keeps (about 7 days) when indexing started are not there |
| stellar.toml | <https://www.doqtri.xyz/.well-known/stellar.toml>. On 2026-12-07 it held the testnet passphrase, `SIGNING_KEY`, `WEB_AUTH_ENDPOINT` (SEP-10), the organisation fields and both contract ids. `doqtri.xyz` redirects to `www.doqtri.xyz`. Source: [`route.ts`](../../../doqtri/frontend/app/.well-known/stellar.toml/route.ts) |
| Contract ids in the project documentation | [README.md](../../../README.md#reviewer-sign-off-testnet) and [the guide](../../../packages/stellar-verify/README.md#which-contracts) |
| Recording | Scenes 5 and 6 of the [demo script](../demo-script.md). The video's link is not added yet: see [Demo video](#demo-video) |

## Deliverable 4: standard sign-in, fee previews and the end-to-end suite

What it is: wallet sign-in through SEP-10, passkey sign-in through SEP-45, a fee shown before each signature and after each write, and one script that runs the whole flow on testnet and writes down every transaction.

| Evidence (SOW 6.1) | Where to see it |
|---|---|
| Merged pull requests | [#154 SEP-10 and fee previews](https://github.com/armlynobinguar/doqtri/pull/154), [#169 SEP-45](https://github.com/armlynobinguar/doqtri/pull/169), [#170 scripted suite and its evidence](https://github.com/armlynobinguar/doqtri/pull/170) |
| SEP-10 sign-in for classic accounts | How it works: [stellar-wallet-integration.md, section 5](../../stellar-wallet-integration.md#5-sign-in-with-sep-10-wp-48-doq-65). It is switched on in production: production's [stellar.toml](https://www.doqtri.xyz/.well-known/stellar.toml) names `WEB_AUTH_ENDPOINT`, and [the route](../../../doqtri/frontend/app/.well-known/stellar.toml/route.ts) writes that line only while the endpoint serves challenges. Recorded sign-ins: [two in the suite run](e2e-20261207T063551.md#sep-10-sign-ins-on-staging), on the staging site, each from challenge to session |
| SEP-10 limits | The two recorded sign-ins used SDK keypairs, not a browser wallet. The [wallet table](../../stellar-wallet-integration.md#wallet-compatibility) lists every browser wallet as "not tested yet". No production sign-in is recorded in the repository |
| SEP-45 sign-in for passkey wallets | How it works: [section 6](../../stellar-wallet-integration.md#6-passkey-sign-in-with-sep-45-wp-48-doq-66). Merged on 2026-12-07 in [#169](https://github.com/armlynobinguar/doqtri/pull/169), behind the flag `STELLAR_WEB_AUTH_SEP45`, which is off by default. A real passkey signature was accepted by the wallet's own contract in [`passkey-sign-in.chain.ts`](../../../doqtri/frontend/e2e/chain/passkey-sign-in.chain.ts), run on a developer machine against the staging database and testnet with Chromium's virtual authenticator. The result (1 passed) is stated in #169 only. The wallet table says it was tested and gives no count. No run log is in the repository |
| SEP-45 limits | **Not yet shown on a deployed site.** On 2026-12-07 neither production's nor staging's stellar.toml named a SEP-45 endpoint. Not tested with a hardware or phone passkey |
| Fee before signing, fee after confirmation | [fee-preview.md](../fee-preview.md): [where the step appears](../fee-preview.md#where-the-step-appears) and what each number means. Source: [`fee-confirm.tsx`](../../../doqtri/frontend/components/vault/fee-confirm.tsx) (the **Network fee** step), [`fee-preview.ts`](../../../doqtri/frontend/lib/stellar/fee-preview.ts), [`receipt-card.tsx`](../../../doqtri/frontend/components/vault/receipt-card.tsx) ("fee charged"). Unit tests run in [CI "App build + unit tests"](https://github.com/armlynobinguar/doqtri/actions/runs/47774183721/job/146477521195) |
| Fee limits | The [estimate-against-actual table](../fee-preview.md#qa-estimate-vs-actual-10-staging-tx) at the end of fee-preview.md is still empty. No screenshot is in the repository. The browser tests click through the fee step without checking it. The scripted suite does not go through the app, so it shows no fee step. The [demo script](../demo-script.md) covers it in scenes 2 to 4 |
| Sign-in sends no transaction and costs no fee | In SEP-10 the wallet signs a challenge transaction that is never sent to the network. The fee step [does not appear for sign-in](../fee-preview.md#where-the-step-appears). The app's guide says sign-in costs nothing: <https://www.doqtri.xyz/docs#quick-start> |
| Scripted end-to-end suite | Source: [`testnet-suite.mjs`](../../../doqtri/frontend/scripts/testnet-suite.mjs). What it covers and how to run it: [e2e.md](../e2e.md). It covers SEP-10 sign-in, anchoring, reviewer assignment, attestation, TTL extension and verification |
| Run log and transaction list | [e2e-20261207T063551.md](e2e-20261207T063551.md) and [the same as JSON](e2e-20261207T063551.json): the one final complete run, 2026-12-07 06:35 to 06:54 UTC. [All 200 transactions](e2e-20261207T063551.md#transactions) with ledger, time, result and fee. Earlier runs that day are listed in [e2e.md](../e2e.md#runs-on-2026-12-07) and are not counted |
| Demo video | [Demo video](#demo-video) |
| Verifier guide | [`packages/stellar-verify/README.md`](../../../packages/stellar-verify/README.md) |

## Targets (SOW 3.6)

Numbers for the suite are from the one final complete run, [e2e-20261207T063551.md](e2e-20261207T063551.md#targets).

| Target | Result | Verdict |
|---|---|---|
| At least 120 testnet transactions from the scripted suite | 187 successful. 13 more failed on purpose (the refusals) and are not counted. Friendbot's funding transactions are not counted | Pass |
| At least 20 reviewer attestations | 70. 50 of them are on one document, made to reach the contract's cap of 50. The other documents have 20 | Pass |
| At least 10 reviewer assignments | 63. 51 of them are on that same document. The other documents have 12 | Pass |
| At least 20 TTL extensions | 60 transactions recorded in the linked evidence: 57 in one keeper run by Doqtri's own deployer on 2026-12-07, 1 on 2026-12-03 and 2 on 2026-12-07 by throwaway accounts. Earlier suite runs on 2026-12-07 sent 5 more, not counted here | Pass. 57 of the 60 are one run by one account |
| At least 1 TTL extension by an account other than Doqtri's | 3 recorded here, by two throwaway accounts that this project's tooling generated and Friendbot funded. Not the deployer, not an admin, not a document owner. Not a third party. The 5 more from earlier suite runs are not counted | Met by a non-deployer account. Not yet met by an outside party |
| 100% of eligible, discoverable entries within 30 days of expiry extended by the keeper; others reported with the reason | No entry came within 30 days of expiry. The closest had 45 days on 2026-12-03 and 41 on 2026-12-07. The 2026-12-07 run, with a forced threshold, extended all 1,131 entries it found: 0 skipped, 0 failed. Nothing was reported as undiscoverable: 317 of 317 node keys were known. A read-only `inspect` on 2026-12-07 at ledger 6121266 found 1,270 entries, all live, with 89.8 to 120 days left | Pass on a condition. No entry came within 30 days, so the rule was shown with a forced threshold. Re-check at the end of the sprint |
| At least 10 verifications with the package against public RPC, including a tampered file that fails | 19, all with the expected result. The tampered file came back `mismatch` | Pass. The package is `@usedoqtri/stellar-verify` |
| The app shows the estimated fee and the maximum fee authorised before every signature in the tested flows, and the fee charged after | Built, on the shared signing paths, and unit-tested. See the fee rows under Deliverable 4 | Shortfall: no recorded run in the repository shows it. The demo script covers it |

## Core acceptance criteria (SOW 4.1)

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| D1 | The registry compatibility gate passes | Pass | [gate.md](../gate.md) |
| D1 | DoqtriSignoff is deployed on testnet with `add_reviewer`, `remove_reviewer`, `attest`, `get_reviewers`, `get_attestations` | Pass | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD), [DEPLOYMENTS.md](../../../signoff/DEPLOYMENTS.md) |
| D1 | Authorization and refusal tests pass | Pass | [CI job](https://github.com/armlynobinguar/doqtri/actions/runs/47774183721/job/146477521122), [refusals on testnet](e2e-20261207T063551.md#refusals) |
| D1 | Build information published, subject to workflow compatibility | Published. It does not verify the deployed binary | [Build verification](#build-verification) |
| D1 | Request review and Sign off in the app | Built and merged. One run in the app on 2026-12-07 is on the ledger. The demo video is to show it once linked | [#156](https://github.com/armlynobinguar/doqtri/pull/156), [#164](https://github.com/armlynobinguar/doqtri/pull/164), [audit page of the in-app run](https://www.doqtri.xyz/d/764f668a-401c-4abd-8e63-fb2a810156bd) |
| D2 | The keeper CLI extends eligible entries | Pass | [keeper-extend-2026-12-07.md](keeper-extend-2026-12-07.md) |
| D2 | At least one extension from an unrelated funded account | Met by a non-deployer account. Not yet by an outside party | [`497b342d…`](https://stellar.expert/explorer/testnet/tx/497b342d242dc01d1e61c47cc053611e14e2a8e4ba72af909f802df1a9a83207) |
| D2 | Restores one archived test entry | Pass, on the superseded registry | [`b944d572…`](https://stellar.expert/explorer/testnet/tx/b944d5722fd9edaf70a9bbb8cab51e3e7c79fa07b03e5005e0d9ea83215c6e62) |
| D2 | Has a runbook | Pass | [keeper.md](../keeper.md) |
| D3 | The package verifies a file, an exported bundle and an attestation against public RPC | Pass | [Verifications](e2e-20261207T063551.md#verifications), [npm](https://www.npmjs.com/package/@usedoqtri/stellar-verify) |
| D3 | The indexer records events the RPC retains and documents gaps | Built, tested and documented. Rows exist on staging by the project's own reading, which cannot be checked publicly. Production not read | [indexer.md](../indexer.md), [Shortfalls](#shortfalls), item 5 |
| D3 | stellar.toml is published | Pass | <https://www.doqtri.xyz/.well-known/stellar.toml> |
| D4 | SEP-10 sign-in works in the tested flows | Pass for the scripted flow. No browser wallet recorded | [Sign-ins](e2e-20261207T063551.md#sep-10-sign-ins-on-staging) |
| D4 | SEP-45 sign-in works in the tested flows | Shortfall: shown on a developer machine, off by default, not on a deployed site | [#169](https://github.com/armlynobinguar/doqtri/pull/169) |
| D4 | Fees are shown before signing and after confirmation | Built and unit-tested. No recorded run | [fee-preview.md](../fee-preview.md) |
| D4 | The scripted end-to-end suite runs | Pass | [e2e-20261207T063551.md](e2e-20261207T063551.md) |

## Optional items (SOW 4.1)

| Item | Status |
|---|---|
| Forkable GitHub Action template for the keeper | Deferred |
| In-app Keep alive action | Deferred |
| Live-until and record-expiry display in the app and on the audit page | Deferred. The audit page already showed "Live until ledger" before this sprint. Nothing was added to it or to the app |
| Backfilling events older than the RPC retains | Deferred |
| Wallets beyond the tested flows | Deferred. The [wallet table](../../stellar-wallet-integration.md#wallet-compatibility) lists them as not tested |

## Registry WASM hash

The sprint must leave the existing registry's code unchanged. These are the readings of its WASM hash on testnet. They are equal.

| Reading | When (UTC) | Latest ledger | Registry WASM hash |
|---|---|---|---|
| Gate record, [gate.md](../gate.md) and [gate.json](../gate.json) | 2026-12-03 02:52 | 6048536 | `ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c` |
| After DoqtriSignoff was deployed, [DEPLOYMENTS.md](../../../signoff/DEPLOYMENTS.md) | 2026-12-03 | 6052444 | `ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c` |
| Before and after the suite run, [e2e-20261207T063551.md](e2e-20261207T063551.md#network-and-contracts) | 2026-12-07 06:35 and 06:54 | | `ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c` |
| Read again for this page | 2026-12-07 07:48 | 6121208 | `ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c` |

In the first and the last reading the registry's instance was last modified in ledger 5461228, before the sprint.

To check it again, in one command (stellar CLI):

```sh
stellar contract fetch --id CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ --network testnet | shasum -a 256
```

It must print `ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c`. The repository's own check does the same and fails if the hash differs. From `doqtri/frontend`, after `npm install`:

```sh
npm run registry-gate -- --expect-wasm ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c
```

Both were run for the last row. Neither signs or sends anything. The sprint ends on 2026-12-14, so run one of them again on that day.

## Demo video

**VIDEO LINK: NOT ADDED YET. Replace this line with the public link to the recording.**

In-app example: <https://www.doqtri.xyz/d/764f668a-401c-4abd-8e63-fb2a810156bd>. On 2026-12-07 the note's owner anchored it ([transaction](https://stellar.expert/explorer/testnet/tx/96f4112c82b5292537dd40b159f735f8197a22436156e61826d149143d2b54a6)), named a reviewer with **Request review** ([transaction](https://stellar.expert/explorer/testnet/tx/1bba15896a6125b3fc72192decbe4e67c4aa420370085c80625125501648bb30)), and the reviewer signed off on version 1 with **Sign off** ([transaction](https://stellar.expert/explorer/testnet/tx/f41c32c146717b29ebc3147c928c08e6a2356a660e779a8e70eeb37b3b4c22d3), ledger 6118643), all in the app on production. The ledger shows the three calls and their signers. It does not show which program sent them. Check the sign-off yourself:

```sh
npx @usedoqtri/stellar-verify attestation 764f668a-401c-4abd-8e63-fb2a810156bd 1 GCE7Y2QJZZI55L5ZA6JXBZGLB63B66SP3ETQZRGUCS4RXQQGI7TXH6VD
```

The script it follows is [demo-script.md](../demo-script.md): sign in, save and anchor a note with the fee step, request a review, sign off as the reviewer, the public audit page and Export bundle, the npm verifier with a tampered file, and the keeper.

## Check it yourself

You need [Node.js](https://nodejs.org) 22.18 or later for the first three, and the [stellar CLI](https://developers.stellar.org/docs/tools/cli) for the last two. Nothing is signed and nothing costs a fee: every command only reads. Each was run on 2026-12-07.

1. **Does this file match what was anchored?**

   ```sh
   curl -sO https://raw.githubusercontent.com/armlynobinguar/doqtri/main/packages/stellar-verify/test/fixtures/doq64-fixture.md
   npx @usedoqtri/stellar-verify file doq64-fixture.md doq64-verify-202612031656
   ```

   Look for `"result": "match"`.

2. **Did this reviewer sign off on version 1?**

   ```sh
   npx @usedoqtri/stellar-verify attestation doq64-verify-202612031656 1 GBQVM6Z4UC4TZ6OSILYA53NCMKAJWFW64MP6W6F5NYCUZP7Z3BVJK4A6
   ```

   Look for `"result": "match"`. It is the attestation on the [audit page example](https://www.doqtri.xyz/d/doq64-verify-202612031656).

3. **Does an exported bundle check out, and does a tampered file fail?**

   ```sh
   B=https://raw.githubusercontent.com/armlynobinguar/doqtri/main/docs/sprint-2/evidence/e2e-20261207T063551
   curl -sO $B/doq68-20261207T063551-a-v3.doqtri-bundle.json -O $B/doq68-20261207T063551-a-v3.md -O $B/doq68-20261207T063551-a-v3.tampered.md
   npx @usedoqtri/stellar-verify bundle doq68-20261207T063551-a-v3.doqtri-bundle.json --file doq68-20261207T063551-a-v3.md
   npx @usedoqtri/stellar-verify file doq68-20261207T063551-a-v3.tampered.md doq68-20261207T063551-a
   ```

   The first prints `"result": "match"`. The second prints `"result": "mismatch"` and exits with code 1.

4. **Is the registry's code unchanged?** Run the command under [Registry WASM hash](#registry-wasm-hash).

5. **Does the deployed DoqtriSignoff have an admin or upgrade function?**

   ```sh
   stellar contract info interface --id CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD --network testnet | grep 'fn '
   ```

   It lists eight functions: `__constructor`, `registry`, `add_reviewer`, `remove_reviewer`, `get_reviewers`, `attest`, `get_attestations`, `get_attestation`. No other.

## Not verified

These could not be checked from public sources while writing this page. They are not claimed above.

- That a sign-in through SEP-10 completes on the production site. Production's stellar.toml names the endpoint; no challenge was requested from it for this page.
- The event indexer's stored rows, from any public source. The reading under [Shortfalls](#shortfalls), item 5, is the project's own, of staging. Production's tables were not read. The audit page can also take its transaction links from RPC, so the page does not prove it.
- The local SEP-45 test run. Its result is stated in pull request #169 only. There is no log to check it against.
- That the in-app example's transactions were sent from the app. They are on the ledger with the owner's and the reviewer's signatures; the ledger does not record the sending program. The browser tests (`signoff.chain.ts`) are not run in CI and no run log is in the repository.
- The on-chain error text of the 13 refusals. The explorer shows the failures; the error codes were not read again from RPC for this page.
- The content of the demo video. This page has no link to it yet.
- Reading a CI job's log on GitHub needs a GitHub sign-in, and GitHub keeps logs for a limited time. The job pages show the result without one.
