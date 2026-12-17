import { test, expect } from "@playwright/test";
import { shortenAddress } from "@/lib/wallet";
import { E2E_WALLET, deleteNote, editableEditor, editorSelection, seedNote, setEditorSelection, uniqueTitle } from "./helpers";

test.describe("vault shell", () => {
  let noteId: string;
  let title: string;

  test.beforeAll(async () => {
    title = uniqueTitle("Shell Note");
    noteId = await seedNote(title, "# Shell Note\n\nBody text.\n");
  });

  test.afterAll(async () => {
    await deleteNote(noteId);
  });

  test("renders the three panes in the brand palette", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);

    // Ribbon
    await expect(page.getByRole("button", { name: "Files" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Graph view" })).toBeVisible();

    // Explorer: its header is the workspace switcher (WP-1.7)
    await expect(page.getByTestId("workspace-switcher")).toBeVisible();
    await expect(page.getByRole("link", { name: title })).toBeVisible();

    // Right panel
    await expect(page.getByRole("tab", { name: "Graph" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Mindmap" })).toBeVisible();
    await expect(page.getByText("Backlinks")).toBeVisible();

    // Status bar
    await expect(page.getByText("Doqtri Dark")).toBeVisible();

    /*
     * The palette actually applied, rather than shadcn's default neutral.
     * Chromium reports these as lab(), so rasterize through a canvas to compare
     * in sRGB and confirm the spec's exact hex values reach the screen.
     */
    const toRgb = (cssColor: string) =>
      page.evaluate((color) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
      }, cssColor);

    const bodyBg = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(await toRgb(bodyBg)).toBe("#08090b");

    const accentVar = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--primary").trim(),
    );
    expect(await toRgb(accentVar)).toBe("#dcdcf2");
  });

  test("the explorer/editor divider resizes", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    // The note page streams its metadata, so load fires before the shell is revealed (DOQ-78).
    await expect(page.getByRole("link", { name: title })).toBeVisible();

    const explorer = page.locator('[data-panel][id*="explorer"], [data-panel]').first();
    const before = (await explorer.boundingBox())!.width;

    // The handle is 1px wide, so drag at its coordinates with a real mouse
    // rather than hover(): if something covered it, the width would not change.
    const handle = (await page.locator('[data-slot="resizable-handle"]').first().boundingBox())!;
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 120, y, { steps: 12 });
    await page.mouse.up();

    const after = (await explorer.boundingBox())!.width;
    expect(after).toBeGreaterThan(before + 40);
  });

  test("the ribbon Files button collapses the explorer", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    const link = page.getByRole("link", { name: title });
    await expect(link).toBeVisible();

    await page.getByRole("button", { name: "Files" }).click();
    await expect(link).toBeHidden();

    await page.getByRole("button", { name: "Files" }).click();
    await expect(link).toBeVisible();
  });

  test("⌘K quick switcher navigates to a note", async ({ page }) => {
    await page.goto("/vault");
    await expect(page.getByText("No note open")).toBeVisible();

    // The shortcut listener attaches on hydration, after the server HTML is
    // already showing, so a press that lands first is dropped. Retry until one
    // is heard.
    const input = page.getByPlaceholder("Go to note…");
    await expect(async () => {
      await page.keyboard.press("ControlOrMeta+k");
      await expect(input).toBeVisible({ timeout: 2_000 });
    }).toPass();

    await input.fill(title);
    await page.getByRole("option", { name: title }).first().click();

    await page.waitForURL(`**/vault/${noteId}`);
    await expect(page.getByRole("tab", { name: title })).toBeVisible();
  });

  test("the sidebar's search bar shows the shortcut and opens the quick switcher, ready to type", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    const search = page.getByRole("button", { name: "Search notes", exact: true });
    const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
    await expect(search).toContainText(mac ? "⌘K" : "Ctrl+K");

    await search.focus();
    await page.keyboard.press("Enter");
    const input = page.getByPlaceholder("Go to note…");
    await expect(input).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(input).toBeHidden();
    await expect(search).toBeFocused();

    await search.click();
    await expect(input).toBeFocused();
    await page.keyboard.type(title);
    await page.keyboard.press("Enter");
    await expect(input).toBeHidden();
  });

  test("settings dialog shows the signed-in account", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    await page.getByRole("button", { name: "Settings" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Settings" })).toBeVisible();
    // Login is wallet-based, so the account line is the shortened public key
    // rather than an email address.
    await expect(dialog.getByText(shortenAddress(E2E_WALLET))).toBeVisible();
    // Disconnect moved to the account menu.
    await expect(dialog.getByRole("button", { name: "Disconnect" })).toHaveCount(0);
  });

  test("ribbon profile button opens the account popover with pages and one log out", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    const trigger = page.getByTestId("ribbon-profile");
    await expect(trigger).toHaveAccessibleName(new RegExp(shortenAddress(E2E_WALLET)));

    await trigger.click();
    // Funded or not, the balance resolves to a value rather than staying "…".
    await expect(page.getByTestId("xlm-balance")).not.toHaveText(/…/, { timeout: 15_000 });
    await expect(page.getByRole("menuitem", { name: "Profile & settings" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Workspace members" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Refresh balance" })).toBeVisible();
    // Not clicked: logging out would end the session the other tests share.
    await expect(page.getByRole("menuitem", { name: "Log out" })).toHaveCount(1);
    await expect(page.getByRole("menuitem", { name: "Disconnect" })).toHaveCount(0);

    await page.getByRole("menuitem", { name: "Workspace members" }).click();
    await page.waitForURL("**/vault/workspace/members");
  });

  test("a new note appears in the explorer and the note count", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    // The note page streams its metadata, so load fires before the shell is revealed (DOQ-78).
    await expect(page.getByRole("link", { name: title })).toBeVisible();
    const explorer = page.getByRole("complementary");
    const before = await explorer.locator('a[href^="/vault/"]').count();

    await page.getByRole("button", { name: "New note" }).click();
    await page.waitForURL((url) => /^\/vault\/[0-9a-f-]{36}$/.test(url.pathname) && !url.pathname.endsWith(noteId));
    const createdId = new URL(page.url()).pathname.split("/")[2];

    try {
      // The note opens before the server has it (DOQ-95).
      await expect(page.getByText(/^Created “/)).toBeVisible();
      await expect(explorer.locator(`a[href="/vault/${createdId}"]`)).toBeVisible();
      await expect(explorer.locator('a[href^="/vault/"]')).toHaveCount(before + 1);
      await expect(page.getByRole("contentinfo")).toContainText(`${before + 1} notes`);
    } finally {
      await deleteNote(createdId);
    }
  });

  test("on a Mac, Ctrl-N in the editor only moves the caret; ⌘N and Ctrl-N elsewhere make a note", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
    test.skip(!mac, "Ctrl-N is the editor's own caret key only on the Mac");
    // The note page streams its metadata, so load fires before the shell is revealed (DOQ-78).
    await expect(page.getByRole("link", { name: title })).toBeVisible();
    const explorer = page.getByRole("complementary");
    const before = await explorer.locator('a[href^="/vault/"]').count();

    // In the note: emacs-style line down, and nothing else.
    await editableEditor(page);
    await setEditorSelection(page, 0);
    await page.keyboard.press("Control+n");
    await expect.poll(async () => (await editorSelection(page)).head).toBeGreaterThan(0);
    await page.waitForTimeout(1_000);
    expect(new URL(page.url()).pathname).toBe(`/vault/${noteId}`);
    await expect(explorer.locator('a[href^="/vault/"]')).toHaveCount(before);

    // Outside the editor, both still make a note.
    for (const combo of ["Meta+n", "Control+n"]) {
      await page.goto(`/vault/${noteId}`);
      await expect(page.getByRole("button", { name: "New note" })).toBeVisible();
      // Retried: a key pressed before hydration has no listener to reach.
      await expect(async () => {
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.keyboard.press(combo);
        await page.waitForURL((url) => /^\/vault\/[0-9a-f-]{36}$/.test(url.pathname) && !url.pathname.endsWith(noteId), {
          timeout: 3_000,
        });
      }).toPass({ timeout: 20_000 });
      await expect(page.getByText(/^Created “/)).toBeVisible();
      await deleteNote(new URL(page.url()).pathname.split("/")[2]);
    }
  });

  test("upload dialog opens and explains the conversion", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    await page.getByRole("button", { name: "Upload document" }).click();

    await expect(page.getByRole("heading", { name: "Upload document" })).toBeVisible();
    await expect(page.getByText("[[wikilinks]]")).toBeVisible();
    // Nothing chosen yet, so the action stays disabled.
    await expect(page.getByRole("button", { name: "Convert" })).toBeDisabled();
  });
});
