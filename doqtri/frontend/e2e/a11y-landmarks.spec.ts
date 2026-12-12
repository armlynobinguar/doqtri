import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test, expect, type Page } from "@playwright/test";
import { deleteNote, editableEditor, editorHasFocus, seedNote, uniqueTitle } from "./helpers";

/*
 * The vault's landmarks (WP-4.9, DOQ-78): one <main id="main"> from the shell,
 * a skip link first in the tab order, one h1 per page and a tab title per view.
 * axe-core is a pinned devDependency, resolved with __filename because specs
 * load as CommonJS here. It is evaluated over CDP rather than added as a
 * script tag, so no page policy can block it.
 */
const AXE_SOURCE = readFileSync(createRequire(__filename).resolve("axe-core/axe.min.js"), "utf8");
const RULES = ["landmark-one-main", "page-has-heading-one", "landmark-no-duplicate-banner"];

async function axeViolations(page: Page): Promise<string[]> {
  await page.evaluate(AXE_SOURCE);
  return page.evaluate(async (rules) => {
    const axe = (window as unknown as { axe: { run: (ctx: Document, opts: unknown) => Promise<{ violations: { id: string }[] }> } }).axe;
    const result = await axe.run(document, { runOnly: { type: "rule", values: rules } });
    return result.violations.map((v) => v.id);
  }, RULES);
}

async function expectLandmarks(page: Page, heading: string | RegExp, title: string) {
  await expect(page.getByRole("heading", { level: 1, name: heading })).toHaveCount(1);
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.locator("main#main")).toHaveAttribute("tabindex", "-1");
  await expect(page).toHaveTitle(title);
  expect(await axeViolations(page)).toEqual([]);
}

/** The first element Tab reaches from the top of the page. */
function firstTabbable(page: Page) {
  return page.evaluate(() => {
    const all = document.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]',
    );
    const first = [...all].find((el) => el.tabIndex >= 0 && !el.hasAttribute("disabled") && el.getClientRects().length > 0);
    return first?.textContent?.trim() ?? null;
  });
}

test.describe("vault landmarks", () => {
  let id: string;
  let otherId: string;
  let title: string;
  let otherTitle: string;

  test.beforeEach(async () => {
    title = uniqueTitle("Landmarks");
    otherTitle = uniqueTitle("Landmarks other");
    id = await seedNote(title, `# ${title}\n\nBody text.\n`);
    otherId = await seedNote(otherTitle, `# ${otherTitle}\n\nOther body.\n`);
  });

  test.afterEach(async () => {
    await deleteNote(id);
    await deleteNote(otherId);
  });

  test("a note: one main, a hidden h1 with its title, the tab named after it", async ({ page }) => {
    await page.goto(`/vault/${id}`);
    await editableEditor(page);
    await expectLandmarks(page, title, `${title} · Doqtri`);

    // A switch on the client renames the tab and the heading too.
    await page.getByRole("link", { name: otherTitle }).first().click();
    await expect(page).toHaveURL((url) => url.pathname === `/vault/${otherId}`);
    await expect(page).toHaveTitle(`${otherTitle} · Doqtri`);
    await expect(page.getByRole("heading", { level: 1, name: otherTitle })).toHaveCount(1);
    await expect(page.locator("h1")).toHaveCount(1);

    // Back from another view to the switched-to note: the tab names it, not the first note.
    await page.getByRole("button", { name: "Graph view" }).click();
    await expect(page).toHaveTitle("Graph · Doqtri");
    await page.goBack();
    await expect(page).toHaveURL((url) => url.pathname === `/vault/${otherId}`);
    await expect(page.getByRole("heading", { level: 1, name: otherTitle })).toHaveCount(1);
    await expect(page).toHaveTitle(`${otherTitle} · Doqtri`);
  });

  test("the skip link comes first and lands in the editor", async ({ page }) => {
    await page.goto(`/vault/${id}`);
    const editor = await editableEditor(page);
    expect(await firstTabbable(page)).toBe("Skip to content");

    const skip = page.getByRole("link", { name: "Skip to content" });
    await skip.focus();
    await expect(skip).toBeInViewport();
    await expect(skip).toHaveCSS("padding-left", "12px");
    await page.keyboard.press("Enter");
    await expect(editor).toBeFocused();
    await expect.poll(() => editorHasFocus(page)).toBe(true);
  });

  test("the vault, graph and mindmap pages", async ({ page }) => {
    await page.goto("/vault");
    await expectLandmarks(page, "No note open", "Vault · Doqtri");

    await page.goto("/vault/graph");
    await expectLandmarks(page, "Graph view", "Graph · Doqtri");
    // Off a note page the skip link lands on <main>; it is the first Tab stop.
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("main#main")).toBeFocused();

    await page.goto("/vault/mindmap");
    await expectLandmarks(page, "Global mindmap", "Mindmap · Doqtri");
  });

  test("the OS reduced-motion setting reaches the page before React does", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/vault");
    await expect(page.locator("html")).toHaveAttribute("data-reduce-motion", "");
  });
});
