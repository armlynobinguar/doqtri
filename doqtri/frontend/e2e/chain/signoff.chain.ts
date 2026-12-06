import { test, expect, type Locator, type Page } from "@playwright/test";
import { rpc } from "@stellar/stellar-sdk";
import { seedNote, serviceRest, uniqueTitle } from "../helpers";
import { createChainUser, deleteChainUser, type ChainUser } from "./accounts";
import { E2E_DOQTRI_ORIGIN } from "../qdit-stub/config";
import { RPC_URL, SIGNOFF_CONTRACT_ID } from "@/lib/stellar/config";
import { assertTestnet, CHAIN_STEP_TIMEOUT_MS, rpcCall, untilConfirmed } from "./testnet";

/**
 * Review request and sign-off on Stellar testnet (WP-4.8, DOQ-62).
 *
 * A (owner) anchors a note and, from the vault's Reviewers panel, names B's
 * passkey wallet as a reviewer, removes it and names it again: each one a
 * DoqtriSignoff transaction. B, signed in, signs off on v1 from the audit
 * page; a second sign-off on v1 (from a tab opened before the first) is
 * refused with the contract's AlreadyAttested, worded. A signed-out visitor
 * then sees the attestation with its transaction link.
 *
 * Needs NEXT_PUBLIC_SIGNOFF_CONTRACT_ID (the testnet DoqtriSignoff, see
 * signoff/DEPLOYMENTS.md) for the dev server and this file alike.
 */
test.describe.configure({ mode: "serial" });

let A: ChainUser;
let B: ChainUser;
let noteId: string;
let reviewerAddress: string;
const title = uniqueTitle("Signoff Note");
const txs: Record<string, string> = {};

test.beforeAll(async ({ browser }) => {
  test.skip(!SIGNOFF_CONTRACT_ID, "NEXT_PUBLIC_SIGNOFF_CONTRACT_ID is not set: there is no sign-off contract to test.");
  await assertTestnet();
  A = await createChainUser(browser, "owner");
  B = await createChainUser(browser, "reviewer");
});

test.afterAll(async () => {
  if (noteId) console.log(`[signoff.chain] note ${noteId} transactions: ${JSON.stringify(txs)}`);
  await deleteChainUser(A);
  await deleteChainUser(B);
});

/** One continuous wait for a toast: toasts leave after a few seconds, so a retry loop could miss one. */
async function toast(page: Page, text: string | RegExp, step: string) {
  try {
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: text }).first()).toBeVisible({
      timeout: CHAIN_STEP_TIMEOUT_MS,
    });
  } catch (error) {
    throw new Error(`"${step}" was not confirmed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The vault's wallet setup dialog, through to a funded passkey wallet; returns its address. */
async function setUpWallet(user: ChainUser): Promise<string> {
  const { page } = user;
  await page.goto("/vault");
  const dialog = page.getByTestId("wallet-setup-dialog");
  await dialog.getByTestId("wallet-setup-create").click();
  await untilConfirmed("wallet deploy and first top-up", async () => {
    await expect(dialog.getByRole("heading", { name: "You're ready to anchor" })).toBeVisible({ timeout: 2_000 });
  }, 240_000);
  await dialog.getByTestId("wallet-setup-done").click();
  const [wallet] = await serviceRest<{ address: string }[]>(`smart_wallets?user_id=eq.${user.userId}&select=address`);
  expect(wallet?.address).toMatch(/^C[A-Z2-7]{55}$/);
  return wallet.address;
}

/** The hash a receipt card links to on Stellar Expert. */
async function receiptTx(scope: Locator): Promise<string> {
  const href = await scope.getByRole("link", { name: /^tx / }).getAttribute("href");
  const hash = /\/tx\/([0-9a-f]{64})$/.exec(href ?? "")?.[1];
  expect(hash, `receipt link ${href}`).toBeTruthy();
  return hash!;
}

/** The transaction is on testnet and succeeded. */
async function assertLanded(hash: string, step: string) {
  const server = new rpc.Server(RPC_URL);
  await untilConfirmed(`${step} on testnet`, async () => {
    const tx = await rpcCall(`getTransaction(${step})`, () => server.getTransaction(hash));
    expect(tx.status).toBe(rpc.Api.GetTransactionStatus.SUCCESS);
  }, 60_000);
}

test("A and B set up passkey wallets", async () => {
  await setUpWallet(A);
  reviewerAddress = await setUpWallet(B);
});

test("A anchors a note, then adds, removes and re-adds B as a reviewer, each a testnet transaction", async () => {
  const { page } = A;
  const personal = (await serviceRest<{ id: string }[]>(`workspaces?created_by=eq.${A.userId}&is_personal=eq.true&select=id`))[0].id;
  noteId = await seedNote(title, "# Signoff Note\n\n## Scope\n\nWhat the reviewer accepts.\n", undefined, {
    workspaceId: personal,
    userId: A.userId,
  });
  await page.goto(`/vault/${noteId}`);
  const anchor = page.getByRole("button", { name: "Save & anchor" });
  await expect(anchor).toBeEnabled({ timeout: 60_000 });
  await anchor.click();
  await toast(page, /Saved & registered as v1/, "anchor v1");

  const panel = page.getByTestId("reviewers-panel");
  await expect(panel.getByText("No reviewers yet.")).toBeVisible();
  const input = panel.getByLabel("Invite a reviewer: Stellar address or email");

  // A typo never reaches a wallet prompt.
  await input.fill("not-an-address");
  await expect(panel.getByText("Enter a reviewer's Stellar address")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Request review" })).toBeDisabled();

  await input.fill(reviewerAddress);
  await panel.getByRole("button", { name: "Request review" }).click();
  await toast(page, "Review requested on-chain", "add reviewer");
  await expect(panel.getByTestId("reviewer-row")).toHaveCount(1);
  await expect(panel.getByText("Reviewer added")).toBeVisible();
  txs.add = await receiptTx(panel);

  await panel.getByRole("button", { name: `Remove reviewer ${reviewerAddress}` }).click();
  await toast(page, "Reviewer removed on-chain", "remove reviewer");
  await expect(panel.getByText("No reviewers yet.")).toBeVisible();
  txs.remove = await receiptTx(panel);

  await input.fill(reviewerAddress);
  await panel.getByRole("button", { name: "Request review" }).click();
  await toast(page, "Review requested on-chain", "add reviewer again");
  await expect(panel.getByTestId("reviewer-row")).toHaveCount(1);
  txs.readd = await receiptTx(panel);

  for (const step of ["add", "remove", "readd"]) await assertLanded(txs[step], `${step} reviewer`);
});

test("B signs off on v1 from the audit page; a second sign-off on v1 is refused", async () => {
  const first = B.page;
  // A second tab, open before the first sign-off lands, still offers the button.
  const second = await B.context.newPage();
  for (const page of [first, second]) {
    // The page is cached for 30 s: reload until it lists B.
    await untilConfirmed("audit page listing B as a reviewer", async () => {
      await page.goto(`/d/${noteId}`);
      await expect(page.getByRole("button", { name: "Sign off on version 1" })).toBeVisible({ timeout: 5_000 });
    }, 120_000);
  }

  const signoff = first.getByTestId("reviewer-signoff");
  await signoff.getByLabel("Note (optional)").fill("Checked the scope section against the brief.");
  await signoff.getByRole("button", { name: "Sign off on version 1" }).click();
  await toast(first, "Signed off on v1", "sign off");
  await expect(signoff.getByText("Signed off")).toBeVisible();
  await expect(signoff.getByText(/^note sha256 /)).toBeVisible();
  txs.attest = await receiptTx(signoff);
  await assertLanded(txs.attest, "attest");

  await second.getByRole("button", { name: "Sign off on version 1" }).click();
  await toast(second, "You've already signed off on this version.", "second sign-off refused");
  await expect(second.getByTestId("reviewer-signoff").getByRole("link", { name: /^tx / })).toHaveCount(0);
  await second.close();
});

test("a signed-out visitor sees the reviewer and the attestation with its transaction link", async ({ browser }) => {
  const visitor = await browser.newPage({ baseURL: E2E_DOQTRI_ORIGIN, storageState: { cookies: [], origins: [] } });
  try {
    // The events indexer runs every minute; run it here too, then reload past the page's 30 s cache.
    await untilConfirmed("attestation with its tx link on the audit page", async () => {
      if (process.env.CRON_SECRET) {
        await visitor.request.get("/api/chain/jobs", { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } });
      }
      await visitor.goto(`/d/${noteId}`);
      const row = visitor.getByTestId("attestation-row").first();
      await expect(row).toContainText("v1", { timeout: 2_000 });
      await expect(row.getByTestId("signoff-tx")).toHaveAttribute("href", new RegExp(`/tx/${txs.attest}$`), { timeout: 2_000 });
    }, 180_000);

    const section = visitor.getByTestId("review-signoff");
    await expect(section.getByTestId("audit-reviewers")).toContainText("named by");
    await expect(section.getByTestId("audit-reviewers").getByTestId("signoff-tx")).toHaveAttribute("href", new RegExp(`/tx/${txs.readd}$`));
    await expect(section.getByText(/^note sha256 /)).toBeVisible();
    // Signed out: nothing to sign.
    await expect(visitor.getByTestId("reviewer-signoff")).toHaveCount(0);
    // The link opens the transaction that recorded it, which succeeded on testnet.
    await assertLanded(txs.attest, "attest (audit link)");
  } finally {
    await visitor.close();
  }
});
