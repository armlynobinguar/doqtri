import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, type Download, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { MANIFEST_FILE, type ExportManifest } from "@/lib/vault-export/manifest";
import { assertNotProduction } from "./guard";
import { seedNote, testUserId, uniqueTitle, userIdForWallet } from "./helpers";
import { createTeamWorkspace, deleteWorkspace, setMember } from "./teams";
import { e2eKeypair, signedInContext } from "./wallet-session";

/**
 * Exporting a workspace's notes as a zip (WP-1.7): from the workspace menu
 * and from the profile page, as owner and viewer, and refused to anyone outside it. The
 * notes live in a team of their own, so other specs' notes are not in it.
 */

const B = e2eKeypair("doqtri-e2e-wallet-b");
const TEXT = "## Overview\n\nSee [[Pricing: v1/v2]].  \n";

let team: string;
let teamName: string;

test.beforeAll(async () => {
  assertNotProduction();
  const me = await testUserId();
  teamName = uniqueTitle("E2E Export");
  team = await createTeamWorkspace(teamName, me);
  const into = { workspaceId: team, userId: me };
  await seedNote("Plan", TEXT, undefined, into);
  await seedNote("Pricing: v1/v2", "## Tiers\n", undefined, into);
});

test.afterAll(async () => {
  if (team) await deleteWorkspace(team);
});

/** Makes the team the workspace the vault shows. */
async function openTeam(page: Page) {
  await page.goto(`/api/workspaces/active?ws=${team}&next=${encodeURIComponent("/vault")}`);
  await page.waitForURL("**/vault");
}

async function readZip(download: Download) {
  const files = unzipSync(new Uint8Array(await readFile(await download.path())));
  return { files, manifest: JSON.parse(strFromU8(files[MANIFEST_FILE])) as ExportManifest };
}

async function exportFromMenu(page: Page): Promise<Download> {
  await page.getByTestId("workspace-switcher").click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-notes").click()]);
  return download;
}

/** From the profile page's Account tab, which names the workspace it exports. */
async function exportFromProfile(page: Page): Promise<Download> {
  await page.goto("/vault/profile");
  const section = page.getByTestId("profile-export");
  await expect(section).toContainText(teamName);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    section.getByRole("button", { name: "Export notes" }).click(),
  ]);
  return download;
}

test.describe("vault export", () => {
  test("the workspace menu downloads every note's exact text", async ({ page }) => {
    await openTeam(page);
    const download = await exportFromMenu(page);
    expect(download.suggestedFilename()).toMatch(/ - Doqtri \d{4}-\d\d-\d\d\.zip$/);
    await expect(page.getByText("Exported 2 notes")).toBeVisible();

    const { files, manifest } = await readZip(download);
    expect(Object.keys(files).sort()).toEqual(["Plan.md", "Pricing- v1-v2.md", MANIFEST_FILE].sort());
    expect(strFromU8(files["Plan.md"])).toBe(TEXT);
    expect(manifest.workspace).toEqual({ id: team, name: teamName });
    expect(manifest.notes.map((note) => note.title)).toEqual(["Plan", "Pricing: v1/v2"]);
    expect(manifest.notes[0].sha256).toBe(createHash("sha256").update(TEXT).digest("hex"));
  });

  test("the profile page exports the workspace on screen, and Settings no longer does", async ({ page }) => {
    await openTeam(page);
    expect((await readZip(await exportFromProfile(page))).manifest.notes).toHaveLength(2);
    await page.getByRole("button", { name: "Settings" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Export notes" })).toHaveCount(0);
  });

  test("one export at a time: the menu waits for the profile page's", async ({ page }) => {
    await openTeam(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/api/workspaces/${team}/export`, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto("/vault/profile");
    const section = page.getByTestId("profile-export");
    await section.getByRole("button", { name: "Export notes" }).click();
    await expect(section.getByRole("button", { name: "Exporting…" })).toBeDisabled();
    await page.getByTestId("workspace-switcher").click();
    await expect(page.getByTestId("export-notes")).toHaveAttribute("aria-disabled", "true");
    const download = page.waitForEvent("download");
    release();
    await download;
    await expect(page.getByTestId("export-notes")).not.toHaveAttribute("aria-disabled", "true");
  });

  test("a viewer can export; someone outside the workspace cannot", async ({ browser }) => {
    const context = await signedInContext(browser, B);
    try {
      const url = `/api/workspaces/${team}/export`;
      expect((await context.request.get(url)).status()).toBe(404);

      await setMember(team, await userIdForWallet(B.publicKey()), "viewer");
      const page = await context.newPage();
      await openTeam(page);
      expect((await readZip(await exportFromMenu(page))).manifest.notes).toHaveLength(2);
      expect((await readZip(await exportFromProfile(page))).manifest.notes).toHaveLength(2);
    } finally {
      await context.close();
    }
  });
});
