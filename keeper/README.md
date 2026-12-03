# doqtri-keeper

Keeps DoqtriRegistry's on-chain storage live. Soroban entries expire when their TTL runs out, and anyone may pay to extend or restore them. This CLI lets any funded Stellar account do that for the whole registry. MIT licensed.

```sh
cd keeper && npm install
node bin/doqtri-keeper.mjs inspect                       # read-only report
node bin/doqtri-keeper.mjs extend --dry-run              # what would be extended, with simulated fees
node bin/doqtri-keeper.mjs extend --secret-file ~/.keeper-secret   # extend entries with 30 days or less left
node bin/doqtri-keeper.mjs restore --dry-run             # archived entries and what restoring them costs
```

Keep the operator secret in a file only you can read (`chmod 600 ~/.keeper-secret`), outside any repo. `KEEPER_SECRET` in the environment also works.

- **Covers** the contract instance (which holds `Admin` and `Revoker`), the WASM code entry, and every persistent `Doc`, `Node`, `Workspace` and `DocWorkspace` entry.
- **Finds keys** in stellar.expert's storage listing, in the registry's RPC events, and in `--keys` files. Every key is then read again over Stellar RPC.
- **Only extends what needs it.** By default that is entries with 30 days or less left (`--threshold-days`). They are extended to 90 days (`--extend-to-days`), in transactions of 20 entries (`--batch-size`).
- **Caps fees per run** at 25 XLM (`--max-fee-xlm`). It stops before the batch that would pass the cap. Extending the whole testnet registry costs about 55 XLM today, so a full run needs `--max-fee-xlm 60`.
- **Testnet by default.** It refuses the public network unless you pass `--allow-mainnet`.
- `--json out.json` writes the full report: every entry and its status, the counts, the transaction hashes and the failures.

Exit codes:

- `0`: done.
- `1`: a batch failed, was unconfirmed or hit the fee cap, or the run hit an error.
- `2`: usage or configuration error.
- `3`: `extend` found archived entries, which need `restore`.

Run `node bin/doqtri-keeper.mjs --help` for all options. The runbook, with key discovery, limitations and the equivalent `stellar` CLI commands, is in [docs/sprint-2/keeper.md](../docs/sprint-2/keeper.md).

```sh
npm test   # unit tests, no network
```
