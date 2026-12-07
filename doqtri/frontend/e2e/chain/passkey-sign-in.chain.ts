import { test, expect } from "@playwright/test";
import { createChainUser, deleteChainUser, setUpWallet, type ChainUser } from "./accounts";
import { assertTestnet, CHAIN_STEP_TIMEOUT_MS } from "./testnet";

/**
 * Passkey sign-in through SEP-45 on Stellar testnet (WP-4.8, DOQ-66).
 *
 * An email account sets up its passkey wallet, signs out, and signs back in
 * from /login with the passkey alone: the wallet's own contract checks the
 * signature in the server's simulation, and the session is the same
 * account's. Nothing is submitted to the network by the sign-in itself.
 *
 * Needs SEP-45 served by the dev server: STELLAR_WEB_AUTH_SEP45=1,
 * STELLAR_WEB_AUTH_CONTRACT_ID, and a STELLAR_WEB_AUTH_SIGNING_KEY /
 * STELLAR_WEB_AUTH_SIGNING_SECRET pair whose account exists on testnet
 * (.env.chain; see docs/stellar-wallet-integration.md). Skipped otherwise.
 */
let user: ChainUser;

test.beforeAll(async ({ browser }) => {
  test.skip(process.env.STELLAR_WEB_AUTH_SEP45 !== "1", "STELLAR_WEB_AUTH_SEP45 is not 1: passkey sign-in is not served.");
  await assertTestnet();
  user = await createChainUser(browser, "passkey-sign-in");
});

test.afterAll(async () => {
  await deleteChainUser(user);
});

test("an email account signs back in with its passkey wallet", async () => {
  test.setTimeout(6 * 60_000);
  const { page, context } = user;
  await setUpWallet(user);

  // Signed out: the session cookies go, the passkey and what this browser knows of the wallet stay.
  await context.clearCookies();
  await page.goto("/login");
  await page.getByRole("button", { name: "Use a passkey" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/vault"), { timeout: CHAIN_STEP_TIMEOUT_MS });

  // The same account, not a new one: the vault names the email that set the wallet up.
  await expect(page.getByTestId("ribbon-profile")).toHaveAttribute("aria-label", `Account: ${user.email}`, { timeout: 30_000 });
});
