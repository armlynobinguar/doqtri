# DoqtriSignoff deployments

Each deployment is bound to one DoqtriRegistry by its constructor and has no
admin or upgrade, so a new registry (or mainnet) needs a new deployment.

## Testnet (WP-4.8, DOQ-59)

Stellar Expert: https://stellar.expert/explorer/testnet/contract/CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD

| | |
|---|---|
| Date | 2026-12-03 (08:16 UTC) |
| Network | Stellar testnet (`Test SDF Network ; September 2015`), RPC `https://soroban-testnet.stellar.org` |
| Contract ID | `CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD` |
| WASM hash (sha256) | `99738baa94faf95cdfc7f7b373fdb21e9db76e475ad786e7872c0dc765226358` (8785 bytes) |
| Upload tx | [`ed5ed050b7f0ec0cfa21264df95374c507d3793284fcc255b7cf237e505182b7`](https://stellar.expert/explorer/testnet/tx/ed5ed050b7f0ec0cfa21264df95374c507d3793284fcc255b7cf237e505182b7) (ledger 6052426) |
| Deploy tx | [`c1dac1c2cad28be08eef886ee917ed38db0659f9e833196bbfdb0428538adf24`](https://stellar.expert/explorer/testnet/tx/c1dac1c2cad28be08eef886ee917ed38db0659f9e833196bbfdb0428538adf24) (ledger 6052428) |
| Constructor arg | `registry` = `CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ` (DoqtriRegistry, testnet) |
| Deployer | `GATIH76SLMO4USROC7KTUCNMBTBRSTGBVHCMNXLGEZRK4CKEFP5SLM2X` |
| Source commit | `b6f57e9c` (`signoff/` last changed in `99479d96`; deployed unmodified) |
| rustc | `1.96.0 (ac68faa20 2026-05-25)`, aarch64-apple-darwin, target `wasm32v1-none` |
| stellar CLI | `27.0.0 (5a7c5fe76530bf4248477ac812fc757146b98cc4)` |
| soroban-sdk | `22.0.11` (root `Cargo.lock`) |

Commands, from a checkout of the source commit:

```bash
cd signoff && stellar contract build
# -> ../target/wasm32v1-none/release/doqtri_signoff.wasm, sha256 99738baa…6358
stellar contract upload --wasm ../target/wasm32v1-none/release/doqtri_signoff.wasm \
  --source doqtri-testnet-deployer --network testnet
stellar contract deploy --wasm-hash 99738baa94faf95cdfc7f7b373fdb21e9db76e475ad786e7872c0dc765226358 \
  --source doqtri-testnet-deployer --network testnet -- \
  --registry CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ
```

### Checks

- **Live code.** `stellar contract fetch --id CATXDMFV…V6CD --network testnet`
  returns a WASM with sha256 `99738baa…6358`. `registry()` returns
  `CCCIDUCF…QRJ`.
- **Rebuild match: PASS.** A second clean build, from `git archive b6f57e9c`
  unpacked in a new directory with an empty `target/`, with the same rustc and
  CLI, gave `99738baa94faf95cdfc7f7b373fdb21e9db76e475ad786e7872c0dc765226358`,
  the deployed hash.
- **Smoke call: PASS.** `get_reviewers` on a random doc id, through
  `doqtri/frontend/lib/bindings/doqtri-signoff.ts`, returns `[]`:
  `SIGNOFF_SMOKE=1 NEXT_PUBLIC_SIGNOFF_CONTRACT_ID=CATXDMFV…V6CD npx vitest run lib/signoff.testnet.test.ts`
  printed `get_reviewers(6fa034ab-e73e-4311-86ef-000fee33d99b) = [], registry() = CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ`.
- **Registry unchanged: PASS.** After the deploy, `npm run registry-gate --
  --expect-wasm ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c`
  (from `doqtri/frontend`) passed: live registry WASM hash
  `ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c`, instance
  last modified in ledger 5461228, latest ledger 6052444. That is the hash in
  `docs/sprint-2/gate.md`.

### Owner steps

- **Vercel staging:** set `NEXT_PUBLIC_SIGNOFF_CONTRACT_ID=CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD`,
  then redeploy. It is a `NEXT_PUBLIC_` variable, so it only takes effect in a new build.
- **Vercel prod:** the same, only while prod runs on testnet. Leave it unset on
  mainnet: a mainnet app needs its own DoqtriSignoff deployed against the
  mainnet registry.
- Once set, stellar.toml lists the contract and the events indexer
  (`GET /api/chain/jobs`) starts storing DoqtriSignoff events.
- Done on 2026-12-03: the `signoff-v0.1.0` tag was pushed and the release
  workflow ran. Its result is below.

### Build workflow

`.github/workflows/signoff-release.yml` runs Stellar Expert's
[soroban-build-workflow](https://github.com/stellar-expert/soroban-build-workflow)
on a `signoff-v*` tag (for example `signoff-v0.1.0`), with
`relative_path: signoff` and `package: doqtri-signoff`.

It ran once, on 2026-12-03, for the tag `signoff-v0.1.0` at commit `adeadbd5`
(the contract source and Cargo files in `signoff/` are the same there as in
`b6f57e9c`; only `DEPLOYMENTS.md` and `README.md` differ):
[run 47231372323](https://github.com/armlynobinguar/doqtri/actions/runs/47231372323),
[release](https://github.com/armlynobinguar/doqtri/releases/tag/signoff-v0.1.0_signoff_doqtri-signoff_pkg0.1.0_cli28.1.0).
The release's `doqtri-signoff_v0.1.0.wasm` has sha256
`5883e30f7e53470329365f6a2b67087c09dc1aa6d6699461b5b15ac6211aca9f` (8802 bytes).
That is not the deployed hash `99738baa…6358`, as expected below. On 2026-12-07
Stellar Expert's API gave `validation.status: unverified` for the contract.

**It can build this layout.** `signoff/` is a member of the root Cargo
workspace; run from `signoff/`, `cargo metadata` finds the package and its
version (0.1.0) and `stellar contract build --package doqtri-signoff` uses the
root `Cargo.lock` and release profile. The same command, run locally with CLI
27, builds without error.

**Its hash will not match this deployment.** The workflow always adds
`--meta source_repo=github:<owner>/<repo>` to the build, which writes a custom
section into the WASM. Run locally with the same rustc and CLI 27, that alone
changes the hash to `349cca0f…3dc3`. It also builds with `--optimize`, which
changes the hash again. The workflow also uses its own stellar CLI
(28.1.0 at the pinned commit) and the latest stable Rust on Linux x86-64; the
registry fixture already showed a GitHub Actions build differing from the local
one (`9edf7fba…` vs `ac258c87…`). So the release page will show the source and
run for its own hash, and Stellar Expert will not mark this testnet deployment
as source-verified. AC2 rests on the local rebuild match above. For a
deployment Stellar Expert can verify (for mainnet), deploy the WASM attached to
the workflow's release instead of a local build.

Upstream notes: `relative_path` is a plain path (the workflow appends it to the
checkout directory), not the JSON list its README example shows. The release
it creates gets its own tag, e.g. `signoff-v0.1.0_signoff_doqtri-signoff_pkg0.1.0_cli28.1.0`
for the tag `signoff-v0.1.0`.
