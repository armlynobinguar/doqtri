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
 * and from Settings, as a viewer, and refused to anyone outside it. The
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

  test("Settings exports the workspace on screen", async ({ page }) => {
    await openTeam(page);
    await page.getByRole("button", { name: "Settings" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`Every note in ${teamName}`);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Export notes" }).click(),
    ]);
    expect((await readZip(download)).manifest.notes).toHaveLength(2);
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
    } finally {
      await context.close();
    }
  });
});
