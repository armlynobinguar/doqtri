# Fee previews (WP-4.8, DOQ-67)

Before the app asks a wallet or passkey to sign a fee-bearing transaction, it shows a **Network fee** step. That step gives the estimated fee and the most the signature authorises. After the write lands, the ship panel's receipt shows the fee actually charged.

Code:

- `doqtri/frontend/lib/stellar/fee-preview.ts`: the numbers, the 30 s `getFeeStats` cache, `actualFeeFromResult` and `confirmFee`.
- `doqtri/frontend/components/vault/fee-confirm.tsx`: `FeeConfirmHost`, the dialog, which is mounted once in `app/vault/layout.tsx`. Also `FeeSummary`, the same text for an inline step.

## Where the step appears

It sits on the shared signing paths, so every write that goes through them gets it:

| Signer | Path | Writes |
|---|---|---|
| Freighter or another `G…` wallet | `contract-client.ts` `signSendAndConfirm` | Save & anchor (`register_document`, `update_document`, `update_document_as`), Mark done and qdit status batches (`anchor`, `anchor_as`), Sync node status and GitHub link statuses (`set_node_status`, `set_node_status_as`), `assign_document`, workspace `create_workspace`, `add_editor` and `add_admin`, and DoqtriSignoff's Request review, Remove and Sign off (`add_reviewer`, `remove_reviewer`, `attest`, through `signoff-client.ts`, DOQ-62) |
| Freighter | `market-client.ts` `send` | Marketplace list, buy, tip, change price, delist and relist |
| Passkey wallet, user pays (testnet) | `passkey-wallet.ts` `payAndRelay` | All of the above, for email accounts |

The step does not appear for:

- Sponsored passkey writes (`signAndRelay`, on networks without a fee forwarder). The user pays nothing, so there is no fee to confirm. The receipt says "Sponsored by Doqtri (≈ X XLM)" instead. `confirmFee` skips any preview marked `sponsored`.
- Wallet sign-in, and SEP-10 later. These are signatures over a challenge, not transactions, so no fee is charged. The sign-in code was left alone, so there is no "No fee" label yet.
- Workspace transfer approvals (`signTransferApproval`). The user signs an auth entry only; the server submits it and pays.
- Wallet creation (`createPasskeyWallet`). Channels submits and pays for it.
- Adding or removing a passkey (`addPasskey`, `removePasskey`). These are not covered: the kit's `signAndSubmitAdmin` builds, signs and submits them internally, and nothing simulated is exposed to preview.

**Cancel** throws a `FEE_DECLINED` DoqtriError ("Cancelled before signing this step.") before any wallet prompt opens. It is a separate code from the wallet's own `USER_REJECTED`, which keeps its error toast. Callers report a cancel quietly: an info toast, or nothing in dialogs that show errors inline. Where an earlier step already landed, they say what landed:

- Workspace assignment after a write: "Note saved on-chain; workspace assignment cancelled."
- qdit batches: "1 of 3 signed, the rest cancelled."
- GitHub link syncs: "1 of 3 synced, the rest cancelled."

If no host is mounted (tests, server code), the write goes ahead without the step.

**Over the cap:** when `estimatedTotal` is above `maxAuthorized`, the dialog says the write would be refused and disables Continue. Otherwise a user-paid write would only fail at the relay, after the passkey prompt.

**Focus:** the dialog opens with Cancel focused, so pressing Enter never authorises a fee.

**Wording:**

- Freighter: "Estimated fee ≈ X XLM · up to Y XLM authorised · the network may charge less; this is an estimate".
- User-paid passkey: "You'll be charged about X XLM. Doqtri's safety cap for this write is Y XLM; the relay refuses anything above it." The cap is the signed `max_fee` (500 XLM on testnet). Changing it is out of scope here.

## What each number means

All amounts are in stroops (1 XLM = 10,000,000). The UI shows them in XLM.

| Field | Meaning |
|---|---|
| `resourceFeeStroops` | The simulation's `minResourceFee`: CPU, I/O, ledger rent and events. |
| `inclusionFeeStroops` | The inclusion fee expected, never below the 100-stroop base fee. For a `G…` write this is the transaction's bid, or the network's median Soroban inclusion fee (`getFeeStats().sorobanInclusionFee.p50`) when the median is lower. For a user-paid passkey write it is the relay's fixed 1,000 (`RELAY_INCLUSION_FEE_STROOPS`), which the relay always charges. |
| `estimatedTotal` | Resource fee plus inclusion fee. This is an estimate, not a cap. |
| `maxAuthorized` | `G…` wallet: the assembled transaction's `fee` field (bid + resource fee), the most the network can take from the account. User-paid passkey: the `max_fee` the passkey signs in the FeeForwarder call (`MAX_USER_FEE_STROOPS`, 500 XLM on testnet; `MAX_MARKET_FEE_STROOPS` for market writes). The relay refuses to charge more than this. Sponsored: 0, because the user authorises nothing. |
| `sponsored` | Doqtri pays through Channels. There is no confirm step; the receipt reads "Sponsored by Doqtri (≈ X XLM)". |
| `relay` | A user-paid passkey write. The relay charges it, and `maxAuthorized` is Doqtri's signed safety cap. |

**Fee actually charged** (`WriteReceipt.feeStroops`, shown on the receipt card):

- `G…` wallet: `feeCharged` from the confirmed transaction's result (`pollTransaction`).
- User-paid passkey: the relay's `fee_amount`, which is what moved from the user's wallet. The network fee the relay's channel paid is a separate amount, paid by Doqtri.
- Sponsored: "Sponsored by Doqtri (X XLM)" from `feeCharged` when the receipt already reads the transaction (writes that return a version). Otherwise "Sponsored by Doqtri (≈ X XLM)" from the client's simulation (`estimatedFeeStroops`).
- Pending user-paid writes (relay 202) say "fee: X XLM once confirmed". They are charged that amount only if they land. A write whose result can't be read says "fee charged: unavailable".

## No extra simulation

The preview reuses simulations that already run:

- `G…` writes, and the sponsored receipt estimate, use the generated client's own simulation (`tx.simulation`, `tx.built`).
- User-paid passkey writes use the `forward()` draft simulation that `payAndRelay` already ran to find the wallet's auth entry.

The relay's own two simulations (measure, then charge; DOQ-13) are unchanged. The only new network read is `getFeeStats`, cached for 30 s, and the preview falls back to the bid if that read fails. Tests pin this down:

- `lib/stellar/fee-preview.freighter.test.ts`: no RPC simulation on the Freighter registry and market paths, as before.
- `lib/passkey-wallet.fees.test.ts`: one simulation on the paid path, none on the sponsored path.
- `lib/stellar/direct-submit-pool.test.ts`: two on the relay. That code is untouched; the test only pins the count.

## Known discrepancies

- **User-paid passkey writes come out above the estimate.** The browser's draft simulation has no passkey signature, so it doesn't count the wallet's `__check_auth` (WebAuthn and secp256r1 verification). The relay measures with the signature in place and charges that higher amount. It is still capped at `maxAuthorized`.
- **Freighter writes usually come out below the estimate.** `minResourceFee` includes the refundable part (rent and events), and the network refunds what isn't used. The inclusion fee charged is the going rate, which is often below the bid.
- **The fee can change between preview and submit.** Ledger state, or surge pricing, can move between the simulation and inclusion.
- The fee-stats median covers recent ledgers only, and it is up to 30 s old.

## E2E checks for the e2e ticket

`e2e/chain/accounts.ts` auto-clicks `fee-confirm` so the existing chain flows keep running. That handler would also click through a fee dialog that showed up unprompted. The fee checks therefore need their own page without the handler. They should check that:

1. **The dialog is shown** before the passkey prompt on Save & anchor, Mark done and Sync node status. It has `fee-estimate` and `fee-max`, and Cancel has focus.
2. **Cancel** (`fee-cancel`) gives no passkey prompt and no transaction, shows the info toast "Cancelled before signing this step.", and leaves no receipt. Run one multi-step case too: a GitHub sync of two links, cancelling the second, should say "1 of 2 synced, the rest cancelled."
3. **Receipt fee:** after a confirmed write, `receipt-fee` reads "fee charged: X XLM" and matches the relay's `fee_amount`. A 202 write reads "fee: X XLM once confirmed".
4. **No dialog for sponsored writes.** On a network without a forwarder, the receipt reads "Sponsored by Doqtri (≈ X XLM)".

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
