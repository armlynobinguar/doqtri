import { test, expect, type Page } from "@playwright/test";
import { deleteNote, editableEditor, editorHasFocus, noteEditor, readNote, seedNote, uniqueTitle } from "./helpers";

/*
 * The vault's compact layout (below `lg`). Runs under the `mobile` project, on
 * a phone viewport with touch, so the drawer, tab bar and note views are
 * exercised the way a phone reaches them.
 */
test.describe("mobile vault", () => {
  let noteId: string;
  let linkedId: string;
  let title: string;
  let linkedTitle: string;

  test.beforeAll(async () => {
    title = uniqueTitle("Mobile Note");
    linkedTitle = uniqueTitle("Mobile Linked");
    noteId = await seedNote(title, `# ${title}\n\n## Plan\n\nBody text.\n`);
    linkedId = await seedNote(linkedTitle, `# ${linkedTitle}\n\nSee [[${title}]].\n`);
  });

  test.beforeEach(async ({ page }) => {
    // `next dev` floats its indicator bubble over the bottom-left corner,
    // which on a phone is the Notes tab. Production builds have no bubble.
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = "nextjs-portal { display: none !important; }";
        document.head.appendChild(style);
      });
    });
  });

  test.afterAll(async () => {
    await deleteNote(noteId);
    await deleteNote(linkedId);
  });

  async function expectNoHorizontalScroll(page: Page) {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }

  test("swaps the desktop chrome for a top bar and tab bar", async ({ page }) => {
    await page.goto("/vault");

    const tabs = page.getByRole("navigation", { name: "Primary" });
    await expect(tabs.getByRole("button", { name: "Notes" })).toBeVisible();
    await expect(tabs.getByRole("button", { name: "Mindmap" })).toBeVisible();
    // The ribbon and status bar are desktop-only.
    await expect(page.getByRole("button", { name: "Graph view" })).toBeHidden();
    await expect(page.getByText("Doqtri Dark")).toBeHidden();
    // So is the docked explorer: its notes only appear once the drawer opens.
    await expect(page.getByRole("link", { name: title })).toBeHidden();

    // With no note open, the top bar names the workspace (WP-1.7): a wallet account's is "Personal".
    // A plain line, not a heading (DOQ-78): the page in <main> has the one h1.
    await expect(page.getByRole("banner").getByText("Personal", { exact: true })).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test("the Notes drawer opens a note and gets out of the way", async ({ page }) => {
    await page.goto("/vault");

    // Retried: a tap before hydration lands on server HTML with no handler.
    const link = page.getByRole("link", { name: title });
    await expect(async () => {
      // Once open, the drawer's backdrop covers the tab bar.
      if (!(await link.isVisible())) {
        await page.getByRole("button", { name: "Notes" }).tap({ timeout: 2_000 });
      }
      await expect(link).toBeVisible({ timeout: 2_000 });
    }).toPass();

    await link.tap();
    await page.waitForURL(`**/vault/${noteId}`);
    await expect(link).toBeHidden();
    await expect(page.getByRole("banner").getByText(title, { exact: true })).toBeVisible();
  });

  test("the drawer's search bar closes the drawer and opens the quick switcher, ready to type", async ({ page }) => {
    await page.goto("/vault");
    const search = page.getByRole("button", { name: "Search notes", exact: true });
    await expect(async () => {
      if (!(await search.isVisible())) {
        await page.getByRole("button", { name: "Notes", exact: true }).tap({ timeout: 2_000 });
      }
      await expect(search).toBeVisible({ timeout: 2_000 });
    }).toPass();
    expect((await search.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(search.locator("kbd")).toBeHidden();

    await search.tap();
    const input = page.getByPlaceholder("Go to note…");
    await expect(input).toBeFocused();
    await expect(search).toBeHidden();
    await expect(input).toBeFocused();
    await page.keyboard.type(title);
    await page.getByRole("option", { name: title }).first().tap();
    await page.waitForURL(`**/vault/${noteId}`);
  });

  test("a note splits into Note, Map and Ship views", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);

    // The same live-preview editor as on desktop, alone: no mindmap beside it.
    await expect(noteEditor(page)).toBeVisible();
    await expect(page.getByTestId("live-mindmap")).toHaveCount(0);
    // At 16px or more, iOS does not zoom the page when the editor is focused.
    const fontSize = await noteEditor(page).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(16);
    // Finger-sized formatting buttons.
    const bold = page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Bold" });
    expect((await bold.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await page.getByRole("tab", { name: "Map" }).tap();
    await expect(page.getByRole("tab", { name: "Graph" })).toBeVisible();
    await expect(page.getByTestId("backlinks")).toContainText(linkedTitle);
    await expect(noteEditor(page)).toBeHidden();

    await page.getByRole("tab", { name: "Ship" }).tap();
    await expect(page.getByText("Stellar proof")).toBeVisible();

    await page.getByRole("tab", { name: "Note" }).tap();
    await expect(noteEditor(page)).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test("the formatting bar scrolls sideways with finger-sized targets", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    const bar = page.getByRole("toolbar", { name: "Formatting" });
    await expect(bar).toBeVisible();
    // No More menu on a phone: every group is in the one scrolling row.
    await expect(bar.getByRole("button", { name: "More formatting" })).toHaveCount(0);
    // 20 tools, the style menu, the View menu and full screen.
    await expect(bar.locator("[data-tool-id]")).toHaveCount(23);
    for (const control of await bar.locator("[data-tool-id]").all()) {
      const box = (await control.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    const scroll = await bar.evaluate((el) => {
      const before = el.scrollLeft;
      el.scrollLeft = el.scrollWidth;
      return { room: el.scrollWidth - el.clientWidth, moved: el.scrollLeft - before };
    });
    expect(scroll.room).toBeGreaterThan(0);
    expect(scroll.moved).toBeGreaterThan(0);
    // The last control scrolls into reach; the page itself never scrolls sideways.
    await expect(bar.getByRole("button", { name: "Full screen", exact: true })).toBeInViewport();
    await expectNoHorizontalScroll(page);
  });

  test("the tab bar reaches the vault-wide views", async ({ page }) => {
    await page.goto("/vault");
    const tabs = page.getByRole("navigation", { name: "Primary" });

    await expect(async () => {
      await tabs.getByRole("button", { name: "Graph" }).tap();
      await page.waitForURL("**/vault/graph", { timeout: 2_000 });
    }).toPass();
    await expect(page.getByRole("heading", { name: "Graph view" }).first()).toBeVisible();
    await expectNoHorizontalScroll(page);

    await tabs.getByRole("button", { name: "Mindmap" }).tap();
    await page.waitForURL("**/vault/mindmap");
    await expectNoHorizontalScroll(page);
  });

  test("the top bar's profile button opens the account popover", async ({ page }) => {
    await page.goto("/vault");
    const profile = page.getByTestId("mobile-profile");
    await expect(profile).toBeVisible();

    await expect(async () => {
      await profile.tap();
      await page.getByRole("menuitem", { name: "Profile & settings" }).tap({ timeout: 2_000 });
      await page.waitForURL("**/vault/profile", { timeout: 2_000 });
    }).toPass();
    await expect(page.getByRole("banner").getByText("Profile", { exact: true })).toBeVisible();
    // An account page, not a note: no tab is current.
    const tabs = page.getByRole("navigation", { name: "Primary" });
    await expect(tabs.locator('[aria-current="page"]')).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });
});

/*
 * The title bar on the phone layout (D-121): above the text in the Note view,
 * and its rename shows in the top bar and the Map view's mindmap at once.
 */
test.describe("mobile: the title bar renames the note", () => {
  let id: string | undefined;

  test.beforeEach(async ({ page }) => {
    // See "mobile vault": the dev indicator covers the bottom-left corner.
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = "nextjs-portal { display: none !important; }";
        document.head.appendChild(style);
      });
    });
  });

  test.afterEach(async () => {
    if (id) await deleteNote(id);
    id = undefined;
  });

  test("Done renames: the top bar and the mindmap follow, the text does not", async ({ page }) => {
    const title = uniqueTitle("Phone Plan");
    const text = "## Scope\n\nFirst line.\n";
    id = await seedNote(title, text);
    await page.goto(`/vault/${id}`);
    await editableEditor(page);

    const bar = page.getByRole("textbox", { name: "Note title" });
    await expect(bar).toHaveValue(title);
    await expect(bar).not.toHaveAttribute("readonly");
    const renamed = uniqueTitle("Phone Roadmap");
    await bar.tap();
    await bar.fill(renamed);
    await bar.press("Enter");

    // The top bar names the note by its new title at once, and the caret is in the text.
    await expect(page.getByRole("banner").getByText(renamed, { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: renamed, exact: true })).toHaveCount(1);
    await expect.poll(() => editorHasFocus(page)).toBe(true);
    await expect.poll(async () => readNote(id!), { timeout: 15_000 }).toEqual({ title: renamed, markdown: text });

    await page.getByRole("tab", { name: "Map" }).tap();
    await page.getByTestId("right-panel").getByRole("tab", { name: "Mindmap" }).tap();
    const mindmap = page.getByTestId("right-panel").getByTestId("mindmap");
    await expect(mindmap.getByRole("paragraph").first()).toHaveText(renamed);
    await expect(mindmap.locator(":scope > ul > li > div > span")).toHaveText(["Scope"]);
    await page.getByRole("tab", { name: "Note" }).tap();
    await expect(noteEditor(page)).toBeVisible();
    await expect(bar).toHaveValue(renamed);
  });
});
