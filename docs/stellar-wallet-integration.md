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
| 1. Challenge | `GET /api/auth/sep10?account=G…[&home_domain=…]` | `{ transaction, network_passphrase }`: a challenge signed by `STELLAR_WEB_AUTH_SIGNING_KEY`, home domain and `web_auth_domain` = the serving host, 15-minute time bounds, plus a `client_binding` entry (below). Also sets the binding cookie |
| 2. Sign | wallet `signTransaction` (Stellar Wallets Kit) | the same XDR with the account's signature; never submitted |
| 3. Token | `POST /api/auth/sep10` `{ transaction }` (JSON or form) | `{ token }`: a JWT (`iss` = the endpoint, `sub` = the account, `iat`, `exp` 15 min, `jti`, `bnd` = the binding hash) |
| 4. Session | `POST /api/auth/wallet/session` `{ token }` + the binding cookie | `{ address, access_token, refresh_token }`: the same Supabase user the SEP-53 route opens for that address |

- **Signatures: master key only.** The account's master key must sign, whether the account is on the
  network or not; co-signers do not count and no Horizon read is made. This departs from SEP-10's
  recommendation to weigh an existing account's signers against its thresholds, on purpose: sign-in
  proves ownership of the address for a doqtri session, as the SEP-53 path always has. A co-signer or
  custodian must not get the user's doqtri session, and an account whose master weight is below its
  thresholds must not be locked out.
- **Bound to the app.** The challenge GET sets `doqtri_web_auth_binding`, a random value in an
  httpOnly, Secure, SameSite=Strict cookie (path `/api/auth`, 15 minutes), and puts its sha256 in a
  server-sourced `client_binding` ManageData entry, which SEP-10 allows and the server signature
  covers. The token carries the hash as `bnd`; the session exchange opens a session only when the
  cookie matches. Any SEP-10 client still gets a valid token, but a browser on another origin never
  sees or sends the cookie, so it cannot trade that token for a doqtri session. A client that calls
  the endpoint from a server can read the cookie off the response, so this stops third-party web
  pages, not a determined server-side client; the wallet's own approval of the challenge is still
  the main safeguard. A second sign-in started in another tab replaces the cookie, and the first
  tab's exchange then fails with 401 (connect again).
- **Replay.** Each SEP-10 challenge (by transaction hash), each token (by `jti`) and, since this
  ticket, each SEP-53 challenge token is accepted once, through `consume_web_auth_nonce()` (backend
  migration `20261203100000_web_auth_nonces.sql`). If that cannot be recorded, sign-in answers 503
  rather than let it through. The token's `jti` is spent before the session opens, so a failure there
  costs a retry and never a second session.
- **Rate limits** (`consume_rate_limit()`, from DOQ-54, by hashed caller address and in total, per
  minute; 429 with `Retry-After`, 503 if the count cannot be read):

  | Route | Per address | Everyone |
  | --- | --- | --- |
  | `GET /api/auth/sep10` | 20 | 600 |
  | `POST /api/auth/sep10` | 10 | 300 |
  | `POST /api/auth/wallet/session` | 10 | 300 |

- **Previews.** Home domain, `web_auth_domain` and `iss` follow the host serving the request when it
  is one of this deployment's (the `SITE_URL` host, `VERCEL_URL`, `VERCEL_BRANCH_URL`,
  `VERCEL_PROJECT_PRODUCTION_URL`); any other Host header falls back to `SITE_URL`. So a preview signs
  in for its own host, and a token from one deployment is refused by another. stellar.toml still
  names `SITE_URL`'s endpoint, so a third-party wallet that reads it is sent to that host, not the preview.
- **Not supported.** `client_domain` is ignored, as SEP-10 allows; `memo` and muxed (`M…`) accounts
  are refused; `C…` accounts get a 400 that points at SEP-45.
- **The switch.** `/api/auth/sep10` answers 404 until `STELLAR_WEB_AUTH_SEP10=1`, and 503 while the
  flag is on but `STELLAR_WEB_AUTH_SIGNING_SECRET` is missing or does not belong to
  `STELLAR_WEB_AUTH_SIGNING_KEY`. In both cases stellar.toml leaves `WEB_AUTH_ENDPOINT` out and the app
  signs in through SEP-53 as before (only a 404 or 503 on the challenge GET falls back; a refusal later
  in the SEP-10 flow is shown as an error). The SEP-53 routes (`/api/auth/wallet/challenge`,
  `/api/auth/wallet`) stay for one release, then go.

#### Wallet compatibility

SEP-10 needs `signTransaction`, which every default Stellar Wallets Kit module has. SEP-53 needed
`signMessage`, which Albedo and Rabet refuse, so SEP-10 lets those two sign in for the first time.

| Wallet (kit module) | `signTransaction` | SEP-10 sign-in |
| --- | --- | --- |
| SDK keypair (unit tests: `lib/stellar/sep10.test.ts`, `app/api/auth/sep10/route.test.ts`) | yes | tested: master key, co-signer refused, every refusal |
| Varial (formerly Freighter) | yes | not tested yet |
| xBull | yes | not tested yet |
| Albedo | yes | not tested yet (could not sign in through SEP-53) |
| Rabet | yes | not tested yet (could not sign in through SEP-53) |
| LOBSTR | yes; the kit ignores the requested network | not tested yet |
| Hana, Klever, OneKey, Bitget, Fordefi, Cactus Link, D'CENT, Scopuly, MetaMask (Stellar snap), Ghostsig | yes | not tested yet |
