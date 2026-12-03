# Stellar wallet integration (testnet)

The original end-to-end wallet test: Freighter on testnet, connect, balance and a signed payment,
each verified on-chain. Kept as a record of the integration; the app has moved on since
(signature sign-in, an in-app XLM balance with a pre-flight fee check, and passkey wallets for
email accounts).

[← Back to README](../README.md)

### 1. Wallet setup

Freighter installed and switched to **Stellar Testnet**, account funded from
Friendbot with **10,000 XLM**.

<img src="wallet/01-freighter-testnet.png" alt="Freighter on Stellar Testnet funded with 10,000 XLM" width="360" />

| Field | Value |
| --- | --- |
| Network | Stellar Testnet |
| Account | [`GB7KVJMPJDVI6NTRNENAMFGYQAZVRI266B4BZ4UMN2RA2NBHFOB6ZC5D`](https://stellar.expert/explorer/testnet/account/GB7KVJMPJDVI6NTRNENAMFGYQAZVRI266B4BZ4UMN2RA2NBHFOB6ZC5D) |
| Created | 2026-07-27 11:03:17 UTC |
| Initial balance | 10,000 XLM |

### 2. Wallet connection

Connect and disconnect are implemented in the app via
[Stellar Wallets Kit](https://stellarwalletskit.dev/) pinned to `Networks.TESTNET`
(Freighter plus the other default modules).

![Doqtri landing page with Connect wallet](wallet/02-connect-wallet.png)

| Behavior | Code |
| --- | --- |
| **Connect** — opens the wallet modal, returns the public key | `connectWallet()` in `doqtri/frontend/lib/wallet.ts` |
| Session exchange — proven wallet → Supabase session | `doqtri/frontend/lib/wallet-session-server.ts` (SEP-10 and SEP-53 routes, see 5.) |
| Connect button + redirect to `/vault` | `doqtri/frontend/components/auth/login-form.tsx` |
| **Disconnect** — kit disconnect + Supabase sign-out | `disconnectWallet()` in `lib/wallet.ts`, called from `components/vault/settings-dialog.tsx` |
| Live address changes | `onWalletState()` (kit `STATE_UPDATED` event) |

The kit is imported lazily inside each function because it touches `localStorage`
during module evaluation, which breaks server rendering of client components.

### 3. Balance handling

The connected account's XLM balance, read from testnet Horizon and shown on
Stellar Expert after the transaction below:

![Account balance on Stellar Expert testnet](wallet/03-balance.png)

**Balance after send:** `9,999.9053473 XLM` — 10,000 minus the 2 XLM payment and fees.

> **Status:** the balance is fetched and verified on-chain, but it is not yet
> rendered in the Doqtri UI — there is no balance component in
> `doqtri/frontend/` today. Wiring `@stellar/stellar-sdk` (already a dependency)
> to a Horizon `loadAccount` call and displaying it in the vault header is the
> remaining piece.

### 4. Transaction flow

A 2 XLM payment signed with Freighter on testnet:

![Successful transaction on Stellar Expert testnet](wallet/04-transaction.png)

| Field | Value |
| --- | --- |
| **Status** | ✅ Successful |
| **Transaction hash** | [`38a1ccf5a26e236756c961e2a8e26ecb56856c91fff7f90b8dd0d9b72bedac4e`](https://stellar.expert/explorer/testnet/tx/38a1ccf5a26e236756c961e2a8e26ecb56856c91fff7f90b8dd0d9b72bedac4e) |
| Ledger | 3826447 |
| Processed | 2026-07-27 11:13:09 UTC |
| Amount | 2 XLM |
| From → To | `GB7KVJ…B6ZC5D` → `GCPF…4YUN` |
| Fee charged | 0.00001 XLM |

> **Status:** the payment was built and signed through Freighter on testnet and
> confirmed on-chain. In-app send UI (amount form, pending spinner, success /
> failure state, hash link) is not implemented in `doqtri/frontend/` yet — the
> transaction-feedback pattern described under **Web app** above lives in the
> legacy `web/` frontend.

### 5. Sign-in with SEP-10 (WP-4.8, DOQ-65)

Wallet sign-in moves from a signed message (SEP-53) to
[SEP-10](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md) v3.4 for
classic `G…` accounts. Passkey (`C…`) accounts follow with SEP-45 (DOQ-66).

| Step | Endpoint | Shape |
| --- | --- | --- |
| 1. Challenge | `GET /api/auth/sep10?account=G…[&home_domain=…]` | `{ transaction, network_passphrase }`: a challenge signed by `STELLAR_WEB_AUTH_SIGNING_KEY`, home domain and `web_auth_domain` = the site's host, 15-minute time bounds |
| 2. Sign | wallet `signTransaction` (Stellar Wallets Kit) | the same XDR with the account's signature; never submitted |
| 3. Token | `POST /api/auth/sep10` `{ transaction }` (JSON or form) | `{ token }`: a JWT (`iss` = the endpoint, `sub` = the account, `iat`, `exp` 15 min, `jti`) |
| 4. Session | `POST /api/auth/wallet/session` `{ token }` | `{ address, access_token, refresh_token }`: the same Supabase user the SEP-53 route opens for that address |

- **Signatures.** An account that is not on the network yet must sign with its master key. An existing
  account must reach its medium threshold with its own signers, read from Horizon (a threshold of 0
  counts as 1; weight-0 signers do not count).
- **Replay.** Each challenge (by transaction hash) and each token (by `jti`) is accepted once, through
  `consume_web_auth_nonce()` (backend migration `20261203100000_web_auth_nonces.sql`). If that
  cannot be recorded, or Horizon cannot be read, the endpoint answers 503 rather than let a sign-in through.
- **Not supported.** `client_domain` is ignored, as SEP-10 allows; `memo` and muxed (`M…`) accounts
  are refused; `C…` accounts get a 400 that points at SEP-45.
- **The switch.** `/api/auth/sep10` answers 404 until `STELLAR_WEB_AUTH_SEP10=1`, and 503 while the
  flag is on but `STELLAR_WEB_AUTH_SIGNING_SECRET` is missing or does not belong to
  `STELLAR_WEB_AUTH_SIGNING_KEY`. In both cases stellar.toml leaves `WEB_AUTH_ENDPOINT` out and the app
  signs in through SEP-53 as before. The SEP-53 routes (`/api/auth/wallet/challenge`, `/api/auth/wallet`)
  stay for one release, then go.

#### Wallet compatibility

SEP-10 needs `signTransaction`, which every default Stellar Wallets Kit module has. SEP-53 needed
`signMessage`, which Albedo and Rabet refuse, so SEP-10 lets those two sign in for the first time.

| Wallet (kit module) | `signTransaction` | SEP-10 sign-in |
| --- | --- | --- |
| SDK keypair (unit tests: `lib/stellar/sep10.test.ts`, `app/api/auth/sep10/route.test.ts`) | yes | tested: master key, multisig threshold, every refusal |
| Varial (formerly Freighter) | yes | not tested yet |
| xBull | yes | not tested yet |
| Albedo | yes | not tested yet (could not sign in through SEP-53) |
| Rabet | yes | not tested yet (could not sign in through SEP-53) |
| LOBSTR | yes; the kit ignores the requested network | not tested yet |
| Hana, Klever, OneKey, Bitget, Fordefi, Cactus Link, D'CENT, Scopuly, MetaMask (Stellar snap), Ghostsig | yes | not tested yet |
