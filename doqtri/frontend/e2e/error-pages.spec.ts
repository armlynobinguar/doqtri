import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";

/**
 * The styled error and not-found pages (WP-4.9, DOQ-73): each has one h1 and
 * a <main>, and a way back. Inside the vault the shell stays on screen.
 */
async function expectOneHeading(page: Page, name: string | RegExp) {
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.locator("h1:visible")).toHaveCount(1);
  await expect(page.getByRole("main")).toHaveCount(1);
}

// The project's storageState: the shared signed-in e2e user.
test.describe("signed in", () => {
  test("a missing note shows the note-not-found page inside the vault shell", async ({ page }) => {
    await page.goto(`/vault/${randomUUID()}`);
    await expectOneHeading(page, "Note not found");
    await expect(page.getByText("This note was deleted or you don't have access.")).toBeVisible();
    // The shell stays: the ribbon is still there.
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await page.getByRole("link", { name: "Back to vault" }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/vault");
  });

  test("a missing route shows the styled 404 with links home and to the vault", async ({ page }) => {
    await page.goto("/no-such-page-doq-73");
    await expectOneHeading(page, "Page not found");
    await expect(page.getByRole("link", { name: "Open your vault" })).toHaveAttribute("href", "/vault");
    await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
  });
});

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("an unknown mindmap link says it expired or was revoked, with a sign-up link", async ({ page }) => {
    const res = await page.goto("/m/UnknownLinkToken_0123456789ab");
    expect(res?.status()).toBe(404);
    await expect(page).toHaveURL((url) => url.pathname === "/m/UnknownLinkToken_0123456789ab");
    await expectOneHeading(page, "This link expired or was revoked");
    await expect(page.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/signup");
  });
});
