# Fee previews (WP-4.8, DOQ-67)

Before the app asks a wallet or passkey to sign a fee-bearing transaction, it shows a **Network fee** step. That step gives the estimated fee and the most the signature authorises. After the write lands, the ship panel's receipt shows the fee actually charged.

Code:

- `doqtri/frontend/lib/stellar/fee-preview.ts`: the numbers, the 30 s `getFeeStats` cache, `actualFeeFromResult` and `confirmFee`.
- `doqtri/frontend/components/vault/fee-confirm.tsx`: `FeeConfirmHost`, the dialog, which is mounted once in `app/vault/layout.tsx`. Also `FeeSummary`, the same text for an inline step.

## Where the step appears

It sits on the shared signing paths, so every write that goes through them gets it:

| Signer | Path | Writes |
|---|---|---|
| Freighter or another `G…` wallet | `contract-client.ts` `signSendAndConfirm` | Save & anchor (`register_document`, `update_document`, `update_document_as`), Mark done and qdit status batches (`anchor`, `anchor_as`), Sync node status and GitHub link statuses (`set_node_status`, `set_node_status_as`), `assign_document`, workspace `create_workspace`, `add_editor` and `add_admin` |
| Freighter | `market-client.ts` `send` | Marketplace list, buy, tip, change price, delist and relist |
| Passkey wallet, user pays (testnet) | `passkey-wallet.ts` `payAndRelay` | All of the above, for email accounts |
| Passkey wallet, sponsored (networks without a fee forwarder) | `passkey-wallet.ts` `signAndRelay` | All of the above, for email accounts |

The step does not appear for:

- Wallet sign-in, and SEP-10 later. These are signatures over a challenge, not transactions, so no fee is charged. The sign-in code was left alone, so there is no "No fee" label yet.
- Workspace transfer approvals (`signTransferApproval`). The user signs an auth entry only; the server submits it and pays.
- Wallet creation and passkey add/remove. Channels or the kit submit and pay for these.

Cancel throws `USER_REJECTED` ("Cancelled. Nothing was signed or sent.") before any wallet prompt opens. If no host is mounted (tests, server code), the write goes ahead without the step.

## What each number means

All amounts are in stroops (1 XLM = 10,000,000). The UI shows them in XLM.

| Field | Meaning |
|---|---|
| `resourceFeeStroops` | The simulation's `minResourceFee`: CPU, I/O, ledger rent and events. |
| `inclusionFeeStroops` | The inclusion fee expected. For a `G…` write this is the transaction's bid, or the network's median Soroban inclusion fee (`getFeeStats().sorobanInclusionFee.p50`) when the median is lower. For a user-paid passkey write it is the relay's fixed 1,000 (`RELAY_INCLUSION_FEE_STROOPS`), which the relay always charges. |
| `estimatedTotal` | Resource fee plus inclusion fee. This is an estimate, not a cap. |
| `maxAuthorized` | `G…` wallet: the assembled transaction's `fee` field (bid + resource fee), the most the network can take from the account. User-paid passkey: the `max_fee` the passkey signs in the FeeForwarder call (`MAX_USER_FEE_STROOPS`, 500 XLM on testnet; `MAX_MARKET_FEE_STROOPS` for market writes). The relay refuses to charge more than this. Sponsored: 0, because the user authorises nothing. |
| `sponsored` | Doqtri pays through Channels. The step reads "Sponsored by Doqtri (≈ X XLM)". |

**Fee actually charged** (`WriteReceipt.feeStroops`, shown on the receipt card):

- `G…` wallet: `feeCharged` from the confirmed transaction's result (`pollTransaction`).
- User-paid passkey: the relay's `fee_amount`, which is what moved from the user's wallet. The network fee the relay's channel paid is a separate amount, paid by Doqtri.
- Sponsored: `feeCharged` when the receipt already reads the transaction (writes that return a version). Otherwise "sponsored by Doqtri" with no amount.
- Pending writes (relay 202) say "fee: once confirmed". A write whose result can't be read says "fee charged: unavailable".

## No extra simulation

The preview reuses simulations that already run:

- `G…` writes and sponsored writes use the generated client's own simulation (`tx.simulation`, `tx.built`).
- User-paid passkey writes use the `forward()` draft simulation that `payAndRelay` already ran to find the wallet's auth entry.

The relay's own two simulations (measure, then charge; DOQ-13) are unchanged. The only new network read is `getFeeStats`, cached for 30 s, and the preview falls back to the bid if that read fails. Tests pin this down: `lib/passkey-wallet.fees.test.ts` (one simulation on the paid path, none on the sponsored path) and `lib/stellar/direct-submit-pool.test.ts` (two on the relay).

## Known discrepancies

- **User-paid passkey writes come out above the estimate.** The browser's draft simulation has no passkey signature, so it doesn't count the wallet's `__check_auth` (WebAuthn and secp256r1 verification). The relay measures with the signature in place and charges that higher amount. It is still capped at `maxAuthorized`.
- **Freighter writes usually come out below the estimate.** `minResourceFee` includes the refundable part (rent and events), and the network refunds what isn't used. The inclusion fee charged is the going rate, which is often below the bid.
- **The fee can change between preview and submit.** Ledger state, or surge pricing, can move between the simulation and inclusion.
- The fee-stats median covers recent ledgers only, and it is up to 30 s old.

## QA: estimate vs actual (≥10 staging tx)

To be filled by the e2e ticket. One row per staging transaction. Δ = actual − estimate.

| # | Date | Flow | Signer (Freighter / passkey paid / sponsored) | Nodes | Estimate (XLM) | Max authorised (XLM) | Actual (XLM) | Δ | Tx hash |
|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | | |
| 2 | | | | | | | | | |
| 3 | | | | | | | | | |
| 4 | | | | | | | | | |
| 5 | | | | | | | | | |
| 6 | | | | | | | | | |
| 7 | | | | | | | | | |
| 8 | | | | | | | | | |
| 9 | | | | | | | | | |
| 10 | | | | | | | | | |
