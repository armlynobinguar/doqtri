# Keeper extend run, 2026-12-07 (WP-4.8, DOQ-68)

The TTL keeper (`keeper/`, runbook in [../keeper.md](../keeper.md)) extended every storage entry it found on two testnet contracts to 120 days. This file lists the transactions.

- Contracts: DoqtriRegistry `CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ` (provider `registry`) and DoqtriSignoff `CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD` (provider `generic`).
- Operator: `GATIH76SLMO4USROC7KTUCNMBTBRSTGBVHCMNXLGEZRK4CKEFP5SLM2X`, Doqtri's testnet deployer account. It is the account that deployed DoqtriSignoff (see [signoff/DEPLOYMENTS.md](../../../signoff/DEPLOYMENTS.md)). It is the source account of all 57 transactions.
- When: 2026-12-07, 02:48:14 to 02:52:54 UTC, ledgers 6117609 to 6117665, one transaction per ledger.
- Threshold: forced. With the default 30-day threshold nothing would have been selected, because the entries closest to expiry still had 41 days left. See the runbook.

Command. The operator secret is kept outside the repo.

```sh
REG=CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ
SIG=CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD
doqtri-keeper extend --contract "${REG}:registry" --contract "${SIG}:generic" \
  --threshold-days 100 --extend-to-days 120 --max-fee-xlm 130 \
  --secret-file <outside repo> --json report.json
```

## Before and after

Before is the read-only `inspect` at ledger 6117556 (02:43:49 UTC). After is `extend --dry-run` with the same flags at ledger 6117670 (02:53:19 UTC). The keeper rounds days left to one decimal.

| | Before | After |
|---|---|---|
| Entries inspected | 1,131 | 1,131 |
| Live | 1,131 | 1,131 |
| Registry entries (1,121), days left | 41.0 to 96.0 | 120.0 |
| DoqtriSignoff entries (10), days left | 86.2 to 89.4 | 120.0 |
| Earliest live-until ledger | 6825472 | 8191209 |
| Latest live-until ledger | 7776525 | 8191265 |
| Earliest expiry, at 17,280 ledgers per day | about 17 January 2027 | about 6 April 2027 |
| Selected with `--threshold-days 100` | 1,131 | 0 |

Before the run, 388 registry entries (205 `Doc` and 183 `Node`) had the least left: 41.0 days, live until ledgers 6825472 to 6826111.

## Transactions

Hash, entries and batch order come from [keeper-extend-2026-12-07.json](keeper-extend-2026-12-07.json). Ledger, time and fee charged come from Horizon testnet (`/transactions/<hash>`), looked up on 2026-12-07. All 57 were found, and all 57 have `successful: true`. Times are UTC on 2026-12-07.

| Batch | Transaction | Entries | Ledger | Time | Fee charged (XLM) |
|---|---|---|---|---|---|
| 1 | [`a814b0f6f5fa9d06ed61cfdd52dd3cff33174c6f51688af4f80822b95e2b7d7e`](https://stellar.expert/explorer/testnet/tx/a814b0f6f5fa9d06ed61cfdd52dd3cff33174c6f51688af4f80822b95e2b7d7e) | 20 | 6117609 | 02:48:14 | 30.0409382 |
| 2 | [`1975b3c126ab5ee178222e8178bab43e8efb1529b28ab4261745d68dfb3881f3`](https://stellar.expert/explorer/testnet/tx/1975b3c126ab5ee178222e8178bab43e8efb1529b28ab4261745d68dfb3881f3) | 20 | 6117610 | 02:48:19 | 1.3183112 |
| 3 | [`d367009c572461725b6c2a3824d59a8bc577d18517a7b5ce2a795a6e6b77552c`](https://stellar.expert/explorer/testnet/tx/d367009c572461725b6c2a3824d59a8bc577d18517a7b5ce2a795a6e6b77552c) | 20 | 6117611 | 02:48:24 | 1.2600902 |
| 4 | [`9c25db9ad929ee648b123b5d243cc44a500a2483ea57d8f3bb297c841b2eff36`](https://stellar.expert/explorer/testnet/tx/9c25db9ad929ee648b123b5d243cc44a500a2483ea57d8f3bb297c841b2eff36) | 20 | 6117612 | 02:48:29 | 1.1904813 |
| 5 | [`a3f34cdfe4f24cc0113d3957397d8e0ac3a1877fe91cd3a95f34f88839e87350`](https://stellar.expert/explorer/testnet/tx/a3f34cdfe4f24cc0113d3957397d8e0ac3a1877fe91cd3a95f34f88839e87350) | 20 | 6117613 | 02:48:34 | 1.2549657 |
| 6 | [`f92f1fdd2ec317b66d41713afc5c9ba5cd4458ac483c13d9548b3127b89ce12c`](https://stellar.expert/explorer/testnet/tx/f92f1fdd2ec317b66d41713afc5c9ba5cd4458ac483c13d9548b3127b89ce12c) | 20 | 6117614 | 02:48:39 | 1.2340033 |
| 7 | [`ccc3bb820548454c5b037ac40fa80644f8639d26f43c783ac5e0738c5616acae`](https://stellar.expert/explorer/testnet/tx/ccc3bb820548454c5b037ac40fa80644f8639d26f43c783ac5e0738c5616acae) | 20 | 6117615 | 02:48:44 | 1.1818462 |
| 8 | [`21e077a980e733c35f178f7cc0b07cb5f1372084fdf186994f950233637cc170`](https://stellar.expert/explorer/testnet/tx/21e077a980e733c35f178f7cc0b07cb5f1372084fdf186994f950233637cc170) | 20 | 6117616 | 02:48:49 | 1.2304046 |
| 9 | [`86e1f215b356eeadac5af00b440e3bec9ac8502f417d99b81d4e4761bedc33fd`](https://stellar.expert/explorer/testnet/tx/86e1f215b356eeadac5af00b440e3bec9ac8502f417d99b81d4e4761bedc33fd) | 20 | 6117617 | 02:48:54 | 1.2101887 |
| 10 | [`080ade550f464fd6b6a5d60de300310172a93048377b5c547fe78df4fd2b9933`](https://stellar.expert/explorer/testnet/tx/080ade550f464fd6b6a5d60de300310172a93048377b5c547fe78df4fd2b9933) | 20 | 6117618 | 02:48:59 | 1.2322865 |
| 11 | [`4945ee5ce84295d348cd607e6e30e298aad75a67fe9e6c6721d72abe9688ae21`](https://stellar.expert/explorer/testnet/tx/4945ee5ce84295d348cd607e6e30e298aad75a67fe9e6c6721d72abe9688ae21) | 20 | 6117619 | 02:49:04 | 1.2418441 |
| 12 | [`c753bca7fd4d5c82a100577d1748cc24ebc6b778446db844cd0fce4bafee302b`](https://stellar.expert/explorer/testnet/tx/c753bca7fd4d5c82a100577d1748cc24ebc6b778446db844cd0fce4bafee302b) | 20 | 6117620 | 02:49:09 | 1.2471286 |
| 13 | [`ed8453ca826c02920f54f2c1d8e6d587f8146a4dfd73daa69c33d6b7abb91c9a`](https://stellar.expert/explorer/testnet/tx/ed8453ca826c02920f54f2c1d8e6d587f8146a4dfd73daa69c33d6b7abb91c9a) | 20 | 6117621 | 02:49:14 | 1.2499614 |
| 14 | [`c481cd116929d01ac33259007047af0ec007eb6c8c660cdd89d6e91b6eaa1a7b`](https://stellar.expert/explorer/testnet/tx/c481cd116929d01ac33259007047af0ec007eb6c8c660cdd89d6e91b6eaa1a7b) | 20 | 6117622 | 02:49:19 | 1.2523683 |
| 15 | [`4fc77b1264b6fc7bbf36894f9cf52b2bdbade35f79b52cab98c94072199ec0ab`](https://stellar.expert/explorer/testnet/tx/4fc77b1264b6fc7bbf36894f9cf52b2bdbade35f79b52cab98c94072199ec0ab) | 20 | 6117623 | 02:49:24 | 1.3353905 |
| 16 | [`9c211d9b6d0fed65873c7da72e1e8b4477577c38c4fd1f71198b7f2d7169db7d`](https://stellar.expert/explorer/testnet/tx/9c211d9b6d0fed65873c7da72e1e8b4477577c38c4fd1f71198b7f2d7169db7d) | 20 | 6117624 | 02:49:29 | 1.1997267 |
| 17 | [`c2b4b6a6070f4ef234363b57a4d72b822864089579c41625c725dc3f27d92af6`](https://stellar.expert/explorer/testnet/tx/c2b4b6a6070f4ef234363b57a4d72b822864089579c41625c725dc3f27d92af6) | 20 | 6117625 | 02:49:34 | 1.2680517 |
| 18 | [`c4272b79cc39e5f4d7511cf1919606b968e57de579061df08a582b7d87f78e69`](https://stellar.expert/explorer/testnet/tx/c4272b79cc39e5f4d7511cf1919606b968e57de579061df08a582b7d87f78e69) | 20 | 6117626 | 02:49:39 | 1.3386000 |
| 19 | [`f0807717da8d6c277a8ef44d986ca4ba842011b5a21c09901f7f8d939d762246`](https://stellar.expert/explorer/testnet/tx/f0807717da8d6c277a8ef44d986ca4ba842011b5a21c09901f7f8d939d762246) | 20 | 6117627 | 02:49:44 | 1.3265487 |
| 20 | [`9c14b399a9365eb44756e276d32a1efcd91b9433cfa93e88d34eb970a0b7d749`](https://stellar.expert/explorer/testnet/tx/9c14b399a9365eb44756e276d32a1efcd91b9433cfa93e88d34eb970a0b7d749) | 20 | 6117628 | 02:49:49 | 1.2267521 |
| 21 | [`bce235cc96e0bf58c0bf1ce38def2d885a999538d1adb229d595939517a49093`](https://stellar.expert/explorer/testnet/tx/bce235cc96e0bf58c0bf1ce38def2d885a999538d1adb229d595939517a49093) | 20 | 6117629 | 02:49:54 | 1.2093243 |
| 22 | [`de28f0d12f2165f3e8d4de5f1d129f00418d63a881727d13afed888f9a8ceabb`](https://stellar.expert/explorer/testnet/tx/de28f0d12f2165f3e8d4de5f1d129f00418d63a881727d13afed888f9a8ceabb) | 20 | 6117630 | 02:49:59 | 1.2876071 |
| 23 | [`566f0a82e0a5bc125f4d79b83fee8f0e5d037643ecf4cff1ee2f86caa87e89f0`](https://stellar.expert/explorer/testnet/tx/566f0a82e0a5bc125f4d79b83fee8f0e5d037643ecf4cff1ee2f86caa87e89f0) | 20 | 6117631 | 02:50:04 | 1.2311557 |
| 24 | [`8bcba068f3dea54fe9bf31b33e0b07ed249d5f23e6dcc3f16a7efd1d21e70988`](https://stellar.expert/explorer/testnet/tx/8bcba068f3dea54fe9bf31b33e0b07ed249d5f23e6dcc3f16a7efd1d21e70988) | 20 | 6117632 | 02:50:09 | 1.2519929 |
| 25 | [`243a32f69721a8ca7e097c143f9c33596f11e5c80fe9dfd7704769b3c68e1ed5`](https://stellar.expert/explorer/testnet/tx/243a32f69721a8ca7e097c143f9c33596f11e5c80fe9dfd7704769b3c68e1ed5) | 20 | 6117633 | 02:50:14 | 1.2699501 |
| 26 | [`e7f43a49bf4ac5d4cc98a1666773d6ea5c2075d16f433dc48069b3977ccf18c1`](https://stellar.expert/explorer/testnet/tx/e7f43a49bf4ac5d4cc98a1666773d6ea5c2075d16f433dc48069b3977ccf18c1) | 20 | 6117634 | 02:50:19 | 1.3130517 |
| 27 | [`9bafe94f4404db95f730aec137cf0e53f02c752229537b6777f62d287ecead1d`](https://stellar.expert/explorer/testnet/tx/9bafe94f4404db95f730aec137cf0e53f02c752229537b6777f62d287ecead1d) | 20 | 6117635 | 02:50:24 | 1.2586212 |
| 28 | [`4a3367e29ea962fc50be8b2a437932aafd6979db9d0c37e865ca56a05fa479af`](https://stellar.expert/explorer/testnet/tx/4a3367e29ea962fc50be8b2a437932aafd6979db9d0c37e865ca56a05fa479af) | 20 | 6117636 | 02:50:29 | 1.3862990 |
| 29 | [`3fdb95ff0851303575e1ad4054f0110c51e62643ce60d474711da65273026c03`](https://stellar.expert/explorer/testnet/tx/3fdb95ff0851303575e1ad4054f0110c51e62643ce60d474711da65273026c03) | 20 | 6117637 | 02:50:34 | 1.2624216 |
| 30 | [`5217e2b2b0586400e8bf81ae1acc07ae08ed671d205084064291a6f8764e8fb4`](https://stellar.expert/explorer/testnet/tx/5217e2b2b0586400e8bf81ae1acc07ae08ed671d205084064291a6f8764e8fb4) | 20 | 6117638 | 02:50:39 | 1.2234564 |
| 31 | [`d7024abe057319b02d5709aa0c5d97a598ea486b2984491a7b35bbd29282a313`](https://stellar.expert/explorer/testnet/tx/d7024abe057319b02d5709aa0c5d97a598ea486b2984491a7b35bbd29282a313) | 20 | 6117639 | 02:50:44 | 1.3767166 |
| 32 | [`db28c6cc19eeeb1eef4abc68cb96bca870ff5753265559597e7159634afb61e6`](https://stellar.expert/explorer/testnet/tx/db28c6cc19eeeb1eef4abc68cb96bca870ff5753265559597e7159634afb61e6) | 20 | 6117640 | 02:50:49 | 1.2278311 |
| 33 | [`332e1950440d85e31ca385f5790228aff2d0655331461d8a82fcffeb3c23886f`](https://stellar.expert/explorer/testnet/tx/332e1950440d85e31ca385f5790228aff2d0655331461d8a82fcffeb3c23886f) | 20 | 6117641 | 02:50:54 | 1.2405136 |
| 34 | [`3f9f78426b368bc14faaba2813d7545eebc74c482e2cecb01f0085b286e42299`](https://stellar.expert/explorer/testnet/tx/3f9f78426b368bc14faaba2813d7545eebc74c482e2cecb01f0085b286e42299) | 20 | 6117642 | 02:50:59 | 1.2707719 |
| 35 | [`7b1794c88f71ae86334b4d6120a6ff38cb5e893a37dc35edfcec619e87ae771f`](https://stellar.expert/explorer/testnet/tx/7b1794c88f71ae86334b4d6120a6ff38cb5e893a37dc35edfcec619e87ae771f) | 20 | 6117643 | 02:51:04 | 1.2819854 |
| 36 | [`2dc512ed465f61d63ea60b147964796257c0b3b7982512a9862e1d40ea18bf5c`](https://stellar.expert/explorer/testnet/tx/2dc512ed465f61d63ea60b147964796257c0b3b7982512a9862e1d40ea18bf5c) | 20 | 6117644 | 02:51:09 | 1.2203614 |
| 37 | [`ece8d3b9924e2f2f4fc452e3b8fb0f75084ea3ae2fe250b0c48572219e152595`](https://stellar.expert/explorer/testnet/tx/ece8d3b9924e2f2f4fc452e3b8fb0f75084ea3ae2fe250b0c48572219e152595) | 20 | 6117645 | 02:51:14 | 1.2455195 |
| 38 | [`22dfb32dc7c113151ed4a5f33ebfb977b33e05d4b4cddb641b6cb19696340692`](https://stellar.expert/explorer/testnet/tx/22dfb32dc7c113151ed4a5f33ebfb977b33e05d4b4cddb641b6cb19696340692) | 20 | 6117646 | 02:51:19 | 1.2276570 |
| 39 | [`489f4e12bac6ca809c45ec3e0185b1047ba39572e0c915b7c62da3dd86158b04`](https://stellar.expert/explorer/testnet/tx/489f4e12bac6ca809c45ec3e0185b1047ba39572e0c915b7c62da3dd86158b04) | 20 | 6117647 | 02:51:24 | 1.3310878 |
| 40 | [`31d9114e362de24fe97293773afd1db2482ae244082ea6f5ebd32eeb8b723e74`](https://stellar.expert/explorer/testnet/tx/31d9114e362de24fe97293773afd1db2482ae244082ea6f5ebd32eeb8b723e74) | 20 | 6117648 | 02:51:29 | 1.2222180 |
| 41 | [`201f3090d8ff6bbe2e90f6090192f7a55aa408a269051a532c702d734e0c0b3a`](https://stellar.expert/explorer/testnet/tx/201f3090d8ff6bbe2e90f6090192f7a55aa408a269051a532c702d734e0c0b3a) | 20 | 6117649 | 02:51:34 | 1.2686479 |
| 42 | [`68568f085b65f99a36ba2cdfd7c558e4ed679be5d77bacb9bd218525ce3ac2bc`](https://stellar.expert/explorer/testnet/tx/68568f085b65f99a36ba2cdfd7c558e4ed679be5d77bacb9bd218525ce3ac2bc) | 20 | 6117650 | 02:51:39 | 1.2432529 |
| 43 | [`ae74b5a3ef56e454a5961cd0a9708c55339cad7ca865194b373b88eeb5b9a78a`](https://stellar.expert/explorer/testnet/tx/ae74b5a3ef56e454a5961cd0a9708c55339cad7ca865194b373b88eeb5b9a78a) | 20 | 6117651 | 02:51:44 | 1.1186234 |
| 44 | [`289db4dbaa0f587f58d55a856562e486f04aa63abd13f3607b24ee0d73111950`](https://stellar.expert/explorer/testnet/tx/289db4dbaa0f587f58d55a856562e486f04aa63abd13f3607b24ee0d73111950) | 20 | 6117652 | 02:51:49 | 1.1533534 |
| 45 | [`762da999b5c1494c92e2cc6300d61a088d017cf80efaee857d614a6f73219b13`](https://stellar.expert/explorer/testnet/tx/762da999b5c1494c92e2cc6300d61a088d017cf80efaee857d614a6f73219b13) | 20 | 6117653 | 02:51:54 | 1.2569635 |
| 46 | [`e58154b4431d576d524f5bcf3275f9ec97d6d1b6fd8866a55a5c4dc98248c079`](https://stellar.expert/explorer/testnet/tx/e58154b4431d576d524f5bcf3275f9ec97d6d1b6fd8866a55a5c4dc98248c079) | 20 | 6117654 | 02:51:59 | 1.2326408 |
| 47 | [`4b1bd347164393b287f61146a6ba2d7ad8dda356d1df189c6638120fd94f9e1b`](https://stellar.expert/explorer/testnet/tx/4b1bd347164393b287f61146a6ba2d7ad8dda356d1df189c6638120fd94f9e1b) | 20 | 6117655 | 02:52:04 | 1.2834160 |
| 48 | [`3d38401caf7a05bfd8cd2a3e1514e4228fce72f7918056e164b01871fd6bff90`](https://stellar.expert/explorer/testnet/tx/3d38401caf7a05bfd8cd2a3e1514e4228fce72f7918056e164b01871fd6bff90) | 20 | 6117656 | 02:52:09 | 1.2181093 |
| 49 | [`bccfd8f658afb51452b5b548b43c7df9d762ab0fa2d05857e61ed83d7129d102`](https://stellar.expert/explorer/testnet/tx/bccfd8f658afb51452b5b548b43c7df9d762ab0fa2d05857e61ed83d7129d102) | 20 | 6117657 | 02:52:14 | 1.2447454 |
| 50 | [`c855545814b30389514ef19b2707b717fbcec2b0629b96f8087aedba4885dc8c`](https://stellar.expert/explorer/testnet/tx/c855545814b30389514ef19b2707b717fbcec2b0629b96f8087aedba4885dc8c) | 20 | 6117658 | 02:52:19 | 1.1973730 |
| 51 | [`b1f7d3760f6df4844d09230e7ea5ba6d9475b195d96d34114c103e1832b5acdc`](https://stellar.expert/explorer/testnet/tx/b1f7d3760f6df4844d09230e7ea5ba6d9475b195d96d34114c103e1832b5acdc) | 20 | 6117659 | 02:52:24 | 1.3518535 |
| 52 | [`1f31e5102c7b56822df70e96a79cd997a784074341d53518f0e250650a51f2b7`](https://stellar.expert/explorer/testnet/tx/1f31e5102c7b56822df70e96a79cd997a784074341d53518f0e250650a51f2b7) | 20 | 6117660 | 02:52:29 | 1.2860021 |
| 53 | [`041e73bbc2c2b735c41dddcd448ed446470a00a816b0fa61fb0d8e80094f1b14`](https://stellar.expert/explorer/testnet/tx/041e73bbc2c2b735c41dddcd448ed446470a00a816b0fa61fb0d8e80094f1b14) | 20 | 6117661 | 02:52:34 | 1.2489465 |
| 54 | [`df74214e8b2ed9405f9a156b2d699ac477dd66851538cafed2ee9d160f9d9df8`](https://stellar.expert/explorer/testnet/tx/df74214e8b2ed9405f9a156b2d699ac477dd66851538cafed2ee9d160f9d9df8) | 20 | 6117662 | 02:52:39 | 1.2146669 |
| 55 | [`b69fc98aa829f65b4c724384dc6c125af35d55247996b06ff90df0368b609674`](https://stellar.expert/explorer/testnet/tx/b69fc98aa829f65b4c724384dc6c125af35d55247996b06ff90df0368b609674) | 20 | 6117663 | 02:52:44 | 1.2168481 |
| 56 | [`0c02dfbb87fc7f51578cef985518cd227b18729c4f2a054a0030f5e2cee13213`](https://stellar.expert/explorer/testnet/tx/0c02dfbb87fc7f51578cef985518cd227b18729c4f2a054a0030f5e2cee13213) | 20 | 6117664 | 02:52:49 | 1.2580339 |
| 57 | [`bc6b13f52d99c113c923d03e0cbf7d6dacfb088f10befe88a9f4ae4a04560624`](https://stellar.expert/explorer/testnet/tx/bc6b13f52d99c113c923d03e0cbf7d6dacfb088f10befe88a9f4ae4a04560624) | 11 | 6117665 | 02:52:54 | 7.3605919 |

## Totals

- Transactions: 57. Entries extended: 1,131. Skipped, failed and unconfirmed: 0 each.
- Fees charged: 106.3324988 XLM (1,063,324,988 stroops). This is the sum of Horizon's `fee_charged`, the column above. It is what the operator paid.
- Fees bid: 122.3045152 XLM (1,223,045,152 stroops). This is `feeStroops` in the JSON report, the sum of each transaction's `fee`. It is the fee each transaction was submitted with, and it equals the sum of Horizon's `max_fee`.
- The difference, 15.9720164 XLM, was not charged.

## Repeat run

The same command was run again at ledger 6118082 (03:27:39 UTC), with the same operator. Nothing was selected: 1,131 entries inspected, 1,131 live, 0 planned, 1,131 skipped as above the threshold. No transaction was sent and no fee was paid (`transactions` is empty, `feeStroops` is 0). The report is [keeper-extend-repeat-2026-12-07.json](keeper-extend-repeat-2026-12-07.json).

## What the JSON files leave out

The JSON files in this folder are the keeper's `--json` reports with `rows` and `plan.selected` removed. Nothing else was changed. Those two fields list every document id on the registry, 1,131 rows per report, which this evidence does not need. To get the per-entry rows again, run the read-only inspect. It needs no key.

```sh
doqtri-keeper inspect --contract "${REG}:registry" --contract "${SIG}:generic" --json report.json
```

The folder also holds the reports of the read-only steps around the run, trimmed the same way:

- [keeper-inspect-2026-12-07.json](keeper-inspect-2026-12-07.json): `inspect` before the run.
- [keeper-extend-dryrun-2026-12-07.json](keeper-extend-dryrun-2026-12-07.json): `extend --dry-run` before the run, with the estimate.
- [keeper-extend-dryrun-after-2026-12-07.json](keeper-extend-dryrun-after-2026-12-07.json): `extend --dry-run` after the run.

The entry counts per kind, the days-left figures and the live-until ledgers in this file were computed from the rows that were left out.
