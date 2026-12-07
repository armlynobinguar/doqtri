# Sprint 2 demo script (WP-4.8)

A script for a 3 to 5 minute screen recording of the Sprint 2 work, start to finish. Everything in it runs on Stellar testnet. The labels in **bold** are the app's own.

The recording's link goes in the evidence pack: [evidence/README.md](evidence/README.md#demo-video).

## Before recording

- The script is written for the production site, <https://www.doqtri.xyz>, which runs on Stellar testnet. On 2026-12-07 its invite endpoint answered and the staging site's returned 404, so scene 3 does not work on staging. This script was not run on either site: go through scenes 3 and 4 once before recording.
- Two browser profiles, each with a Stellar wallet set to testnet and funded: one for the note's owner, one for the reviewer. Keep the reviewer's `G…` address at hand.
- Sign in once with the reviewer's wallet before scene 3. An invite is tied to the reviewer's account when it is sent, so a reviewer who has never signed in gets an empty **Reviews** list.
- Use a new note that has never been anchored. Scene 2 expects version 1.
- Never show the keeper's full listing on screen. It prints over a thousand document ids, and some read like people's names. Scene 7's command ends in `| tail -3`, which shows the summary only. Do not scroll back above it.
- A private window, for the signed-out audit page.
- A terminal with Node 22.18 or later, in a checkout of this repository with `cd keeper && npm install` done.
- Step 7 reads the chain only. Nothing in this script needs a secret key outside the two wallets.

## Scenes

| # | Time | Show | Say |
|---|---|---|---|
| 1 | 0:00 to 0:30 | `/login`, the **Welcome back** card. Click **Use Varial wallet**, pick the wallet, approve the wallet's prompt. The vault opens. | Sign-in is SEP-10. The wallet signs a challenge transaction. It is never sent to the network, so it costs nothing. |
| 2 | 0:30 to 1:15 | Open a note. In the ship panel click **Save & anchor**. The **Network fee** dialog opens: read out "Estimated fee ≈ … XLM · up to … XLM authorised". Click **Continue to sign** and approve in the wallet. Wait for the toast "Saved & registered as v1". Point at the receipt line "fee charged: … XLM". Click **Anchored .md** and keep the file. | The note's SHA-256 goes to the DoqtriRegistry. The text stays off-chain. The app shows the estimate and the most the signature allows before signing, and the fee charged after. |
| 3 | 1:15 to 1:50 | In the ship panel, under **Reviewers**, paste the reviewer's address into "Invite a reviewer: Stellar address or email". Click **Request review**. The **Network fee** dialog opens again: **Continue to sign**, approve. Toast: "Review requested on-chain". | The owner names a reviewer on DoqtriSignoff. The contract reads the registry to check who the owner is. It never writes to it. |
| 4 | 1:50 to 2:40 | Switch to the reviewer's profile and sign in. Open the account menu, then **Reviews**, then "Open and sign off →" (or open `/d/<docId>` directly). On the audit page: "You're a reviewer of this document." Type a short **Note (optional)**. Click **Sign off on version 1**. **Network fee** dialog, **Continue to sign**, approve. Toast: "Signed off on v1". | The reviewer signs with their own wallet. The attestation is write-once for this reviewer and version. Only the note's hash goes on-chain. |
| 5 | 2:40 to 3:15 | Private window, signed out: open `/d/<docId>`. Scroll to **Review sign-off**: "signed off (1/1)", the reviewer, and the attestation. Click its "Stellar Expert →" link and show the transaction. Back on the page, point at "Live until ledger", then click **Export bundle**. | Anyone can open this page without an account. It reads both contracts. The bundle is a small JSON file: document id, version, hash, transaction, ledger and contract ids. |
| 6 | 3:15 to 4:00 | Terminal, in the downloads folder. Run the three commands under [Verify](#verify). The first two print `"result": "match"`. The third prints `"result": "mismatch"` and exits 1. | This is the published npm package. It asks a public Soroban RPC, not Doqtri. Change one character in the file and it no longer matches. |
| 7 | 4:00 to 4:45 | Terminal, in `keeper/`. Run the command under [Keeper](#keeper). It prints three summary lines. Then open [evidence/keeper-extend-2026-12-07.md](evidence/keeper-extend-2026-12-07.md) and one of its transactions on Stellar Expert, and the 2026-12-03 extension, [`497b342d…`](https://stellar.expert/explorer/testnet/tx/497b342d242dc01d1e61c47cc053611e14e2a8e4ba72af909f802df1a9a83207), on Stellar Expert. | Entries expire unless someone extends them. The keeper lists every entry and its live-until ledger. Doqtri's deployer account extended 1,131 entries in 57 transactions. A throwaway testnet account made by this project's tooling, not the deployer, sent the 2026-12-03 one, because extending needs no permission. |

Passkey sign-in (SEP-45) is not in the script. Its **Use a passkey** button shows on `/login` only where SEP-45 is switched on, and it is off by default.

## Verify

Use the bundle from scene 5 and the file from scene 2. Replace each value in angle brackets before running: `<docId>` is in the audit page's address, `<note>` is the downloaded file's name, and the last argument of the second command is the reviewer's address.

```sh
npx @usedoqtri/stellar-verify bundle <docId>-v1.doqtri-bundle.json --file <note>.md
npx @usedoqtri/stellar-verify attestation <docId> 1 <reviewer G… address>

# Change one character in a copy, then check the copy
sed 's/e/E/' <note>.md > tampered.md
npx @usedoqtri/stellar-verify file tampered.md <docId>
```

Without the app, the same three checks run on files kept in this repository. From the repository root:

```sh
E=docs/sprint-2/evidence/e2e-20261207T063551
npx @usedoqtri/stellar-verify bundle $E/doq68-20261207T063551-a-v3.doqtri-bundle.json --file $E/doq68-20261207T063551-a-v3.md
npx @usedoqtri/stellar-verify attestation doq68-20261207T063551-a 3 GCI2KRCWDWCOUGQNZM5DP47RUA23QZN6TSUBLRI2B2DKZX7VF5ANLQ5D
npx @usedoqtri/stellar-verify file $E/doq68-20261207T063551-a-v3.tampered.md doq68-20261207T063551-a
```

## Keeper

Read-only. It needs no key and sends nothing. Keep the braces in `"${REG}:registry"`: without them zsh reads `:r` as a modifier and changes the value. Keep `| tail -3`: it shows the three summary lines and hides the per-entry listing.

```sh
cd keeper
REG=CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ
SIG=CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD
node bin/doqtri-keeper.mjs inspect --contract "${REG}:registry" --contract "${SIG}:generic" | tail -3
```

It took 11 seconds on 2026-12-07. Three progress lines come first, with entry counts and no document ids. At ledger 6121266 the summary was:

```
inspect on testnet at ledger 6121266
inspected 1270 · live 1270
CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ: 790 documents, 317 of 317 node keys known
```
