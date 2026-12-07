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
classic `G…` accounts. Passkey (`C…`) accounts sign in through SEP-45 (section 6, DOQ-66).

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

| Wallet (kit module) | `signTransaction` | Sign-in (SEP-10 unless noted) |
| --- | --- | --- |
| SDK keypair (unit tests: `lib/stellar/sep10.test.ts`, `app/api/auth/sep10/route.test.ts`) | yes | tested: master key, co-signer refused, every refusal |
| Varial (formerly Freighter) | yes | not tested yet |
| xBull | yes | not tested yet |
| Albedo | yes | not tested yet (could not sign in through SEP-53) |
| Rabet | yes | not tested yet (could not sign in through SEP-53) |
| LOBSTR | yes; the kit ignores the requested network | not tested yet |
| Hana, Klever, OneKey, Bitget, Fordefi, Cactus Link, D'CENT, Scopuly, MetaMask (Stellar snap), Ghostsig | yes | not tested yet |
| Doqtri passkey wallet (`C…`, smart-account-kit; section 6) | not used: the passkey signs an authorization entry | SEP-45. Tested without a passkey: every refusal, with the ledger's verdict stood in (`lib/stellar/sep45.test.ts`, `app/api/auth/sep45/route.test.ts`). Tested on testnet on 2026-12-07 with Chromium's virtual authenticator (`e2e/chain/passkey-sign-in.chain.ts`): the wallet's own contract accepted the passkey's signature in both simulations, which wrote only the two nonces. Not tested yet with a hardware or phone passkey |
| Other contract accounts (`C…`) | not used | SEP-45 token only: `/api/auth/sep45` answers any contract account whose own code accepts the signature, but only a Doqtri passkey wallet opens a session. Not tested |

### 6. Passkey sign-in with SEP-45 (WP-4.8, DOQ-66)

A passkey wallet is a contract account, which cannot sign a SEP-10 transaction.
[SEP-45](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0045.md) v0.1.1 has
it sign an authorization entry instead, and the server asks the ledger whether the wallet's own
code accepts that signature. On `/login`, "Use a passkey" does this for an email account
that has a passkey wallet; the session it opens is that email account's.

| Step | Endpoint | Shape |
| --- | --- | --- |
| 1. Challenge | `GET /api/auth/sep45?account=C…[&home_domain=…]` | `{ authorization_entries, network_passphrase }`: two authorization entries for `web_auth_verify(args)` on the web-auth contract, the server's signed by `STELLAR_WEB_AUTH_SIGNING_KEY`. `args` holds `account`, `home_domain`, `web_auth_domain` (both the serving host), `web_auth_domain_account` and `nonce`. Also sets the binding cookie |
| 2. Check and sign | in the app (`lib/passkey-sign-in.ts`) | the app compares the contract, the function, every argument and the server's signature with this site's own values, and refuses nested calls; then the passkey signs the wallet's entry (smart-account-kit, WebAuthn). The signature is valid for 12 ledgers, about a minute; the server's own lasts the challenge's 15 minutes, and the server takes the shorter one as it is |
| 3. Simulate | Soroban RPC, from the app | the call must return and write nothing but the two accounts' authorization nonces. Entries the simulation only restores from the archive are not writes (see Archival below). Nothing is ever submitted |
| 4. Token | `POST /api/auth/sep45` `{ authorization_entries }` (JSON or form) | `{ token }`: a JWT (`iss` = the endpoint, `sub` = the `C…` account, `iat`, `exp` 15 min, `jti`, `bnd` = the binding hash) |
| 5. Session | `POST /api/auth/wallet/session` `{ token }` + the binding cookie | `{ address, access_token, refresh_token }`: the session of the email account that owns the wallet |

- **What the server checks** (`lib/stellar/sep45.ts`, `lib/stellar/sep45-entries.ts`), each against
  its own configuration and never against another value the client sent: exactly two entries, both
  with address credentials; each one a call of `web_auth_verify` on `STELLAR_WEB_AUTH_CONTRACT_ID`
  with no nested calls and the same single argument; the argument's keys are exactly the five above;
  `home_domain` and `web_auth_domain` are the serving host; `web_auth_domain_account` is the signing
  key; `account` is a contract; one entry is the server's and carries the server's valid signature;
  the nonce is one this server wrote and has not expired. Then it simulates the call with the two
  entries, with authorization enforced: the simulation succeeds only if the wallet's `__check_auth`
  accepts the passkey's signature against the wallet's signers as they are on the ledger now. The
  simulation is always asked to enforce, because the RPC's default records the authorization a call
  needs, instead of checking it, when a transaction carries no entries. Only a simulation that
  carries the call's return value counts: an RPC answer with neither a result nor an error is a 503,
  not an authorization.
- **Replay and expiry.** The nonce holds 16 random bytes, the challenge's expiry (15 minutes) and
  the binding hash, all under the server's signature. Each nonce is accepted once, through
  `consume_web_auth_nonce()`, after the simulation succeeds, so a refused attempt can be signed
  again and an accepted one cannot be sent twice. The token's `jti` is single use as in section 5.
  No new migration.
- **Which account.** A passkey wallet belongs to one email account (`smart_wallets`, written only by
  the relay when it deploys the wallet). The session exchange looks the `C…` address up there and
  opens that account's session with a one-time sign-in link that is made and spent on the server
  and never emailed; the account's password is not read or changed. An owner whose email is not
  already confirmed is refused before any link is made, so spending the link is never what confirms
  an email. An address that is nobody's wallet, or whose owner is gone, banned or unconfirmed, gets
  the same 401 as an invalid token, and `/api/auth/sep45` itself never looks an address up, so no
  answer says whether an address or an email has an account. A Supabase call that fails for any
  other reason is a 503, never that 401.
- **No session for anyone but the owner.** The link is made for the owner's email as read a moment
  before. Supabase signs up an address it does not know, so if the owner's email changed between
  those two calls, the link would belong to a new, unconfirmed user at the old address. The link's
  user id and the session's user id are both compared with the wallet's owner, and a mismatch is a
  503: that user is never signed in and the link is not spent. The check does not undo the stray
  user, which stays unconfirmed and without a wallet. In every other case a SEP-45 token creates no
  user.
- **Rate limits**, the same as section 5:

  | Route | Per address | Everyone |
  | --- | --- | --- |
  | `GET /api/auth/sep45` | 20 | 600 |
  | `POST /api/auth/sep45` | 10 | 300 |
  | `POST /api/auth/wallet/session` | 10 | 300 |

- **Bound to the app, previews.** As in section 5: the binding cookie's hash travels in the nonce
  instead of a ManageData entry, and the domains and `iss` follow the serving host.
- **Not supported.** `client_domain` is ignored, as SEP-45 allows. `G…` accounts get a 400 that
  points at SEP-10.
- **This device only, for now.** The passkey prompt names no account, so the app learns which wallet
  a passkey opens from what this browser already stored when the wallet was created or used here.
  On a device that has never used the wallet, passkey sign-in says so and the user signs in with
  email. Lifting this needs a wallet lookup that answers signed-out callers.

#### The web-auth contract

Doqtri deploys no web-auth contract. `STELLAR_WEB_AUTH_CONTRACT_ID` must name an instance of the
SEP's reference contract, and the server refuses any other code.

| Field | Value |
| --- | --- |
| Testnet contract | [`CDAJ6XIGPUO6EDCJ2TFLZTUVPHOI3TJSJOXHSQLFSQ3RDEQ3AMPNVGPY`](https://stellar.expert/explorer/testnet/contract/CDAJ6XIGPUO6EDCJ2TFLZTUVPHOI3TJSJOXHSQLFSQ3RDEQ3AMPNVGPY) |
| Wasm hash | `3c8d0b8b347752e57abe0b50380401ca8f5793bc971b685fd072571bbf5d54cc` |
| Source | [stellar/sep45-reference](https://github.com/stellar/sep45-reference) at `3dcabc965f01512a631d2c0c6999786f5f6a01cd`, the build SEP-45 lists for pubnet |

How it was chosen, all read from the ledger on 2026-12-07:

- The wasm on testnet has the hash above (sha256 of the code entry), which is the hash SEP-45
  publishes for the reference build, and its metadata names `github:stellar/sep45-reference`.
- Its interface is one function, `web_auth_verify(args: Map<Symbol, String>)`. There is no
  constructor argument, no admin, no upgrade function and no storage, so an instance can never
  change and belongs to no operator: any server may share it.
- A recording simulation shows it asks for authorization from exactly `account` and
  `web_auth_domain_account`, with no nested calls. Enforced simulations with throwaway keys were
  accepted only with both valid signatures, and refused an unsigned, missing, foreign or expired
  client signature and arguments that differ from the signed ones.
- Trust rests on the code hash, not on who created the instance (an unnamed testnet account). The
  server reads the instance's wasm hash before use (`WEB_AUTH_WASM_HASH` in `lib/stellar/sep45.ts`)
  and answers 503 if it differs.

The testnet contract the Anchor Platform guide names
(`CD3LA6RKF5D2FN2R2L57MWXLBRSEWWENE74YBEFZSSGNJRJGICFGQXMX`) is not used: it runs different code
with an `upgrade` function, and the secret of its admin account is published in the
anchor-platform repository's tests. Anyone could replace its code with one that approves every
account, so a sign-in checked against it proves nothing. The wasm check refuses it.

#### Running it

- **The switch.** `/api/auth/sep45` answers 404 until `STELLAR_WEB_AUTH_SEP45=1`, and 503 while the
  flag is on but the signing key pair or `STELLAR_WEB_AUTH_CONTRACT_ID` is not set up, the contract
  is not the reference one, or the RPC cannot be read. On mainnet it also answers 503 unless
  `SOROBAN_RPC_URL` is set, so that a public default RPC never decides a sign-in. stellar.toml's
  `WEB_AUTH_FOR_CONTRACTS_ENDPOINT` and `WEB_AUTH_CONTRACT_ID`, the passkey button on `/login`, the
  session exchange taking SEP-45 tokens and the SEP-10 endpoint's wording for `C…` accounts follow
  the configuration alone: the flag, the key pair, a well-formed contract ID and, on mainnet, the
  RPC. They do not read the ledger. So with a contract ID that is well formed but not the reference
  contract, or while the RPC is down, the toml still names the endpoint and the button still shows,
  while the endpoint answers 503 and no token is issued. With the flag off, sign-in is exactly as
  before.
- **The signing key's account must exist on the network.** The simulation checks the server's
  signature as the ledger would, and a `G…` key with no account fails it. SEP-10 has no such need.
  On testnet, fund `STELLAR_WEB_AUTH_SIGNING_KEY` once with Friendbot. It needs no balance beyond
  the reserve: nothing is submitted.
- **Archival.** Simulation restores archived entries in memory and lists them among the call's
  writes, with their positions in the transaction data's `archivedSorobanEntries`. The web-auth
  contract's instance is archived on testnet today and its code entry will be after ledger 6628388
  (about 2027-01-05); a wallet that has not been used for a long time can have its own instance,
  storage or code archived, and so can the policy it reads. The server's simulation succeeds in all
  those cases, and so does the app's check in step 3: it skips exactly the listed positions and
  applies SEP-45's rule (only the two nonces) to every other write. This is wider than SEP-45's
  wording, which names only the web-auth contract's instance. A restore brings an entry back
  unchanged, and the passkey's signature covers one call with no nested calls, so nothing more is
  authorized by it. Nothing needs doing on the network.
