import { test, expect } from "@playwright/test";
import {
  deleteNote,
  editableEditor,
  editorLine,
  expectEditorText,
  noteEditor,
  placeCaretAfter,
  readNote,
  replaceEditorText,
  seedNote,
  uniqueTitle,
} from "./helpers";

test.describe("editor", () => {
  let noteId: string;
  let title: string;

  test.beforeEach(async () => {
    title = uniqueTitle("Editor Note");
    noteId = await seedNote(title, "# Editor Note\n\nOriginal body.\n");
  });

  test.afterEach(async () => {
    await deleteNote(noteId);
  });

  test("the markdown editor mounts client-side", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);

    // ssr:false means the fallback shows first, then the real editor replaces it.
    await expect(noteEditor(page)).toBeVisible();
    await expectEditorText(page, /# Editor Note/);

    // Live preview: with no caret in it, the heading renders, its hash hidden.
    await expect(editorLine(page, "Editor Note")).toHaveText("Editor Note");
    await expect(editorLine(page, "Editor Note")).toHaveClass(/cm-lp-h1/);
  });

  test("word count updates in the status bar as you type", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    await editableEditor(page);

    // "# Editor Note\n\nOriginal body." -> 4 words: the rendered text, not the "#".
    await expect(page.getByText(/^\d+ words?$/)).toContainText("4 words");

    await placeCaretAfter(page, "Original body.");
    await page.keyboard.type(" plus three more words");

    await expect(page.getByText(/^\d+ words?$/)).toContainText("8 words");
  });

  test("an edit debounce-saves and survives a reload", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    await replaceEditorText(page, "# Editor Note\n\n## New Section\n\nEdited body.\n");

    // The status bar is the only surface that reports the debounced write.
    await expect(page.getByText("Saving…")).toBeVisible();
    await expect(page.getByText("Saved")).toBeVisible({ timeout: 15_000 });

    // Confirm it actually reached Postgres, not just the UI.
    const stored = await readNote(noteId);
    expect(stored.markdown).toContain("## New Section");
    expect(stored.markdown).toContain("Edited body.");

    await page.reload();
    await expectEditorText(page, /## New Section/);
  });

  test("a failed save retries, offers Retry and guards the tab until saved (DOQ-72)", async ({ page }) => {
    // Saves fail while `failing` is above 0, counting down per failed save.
    let failing = Infinity;
    await page.route(`**/api/notes/${noteId}`, (route) => {
      if (route.request().method() !== "PUT" || failing <= 0) return route.fallback();
      failing -= 1;
      return route.abort("internetdisconnected");
    });
    await page.goto(`/vault/${noteId}`);
    await editableEditor(page);
    // Typed, not dispatched: Chrome only asks before unload after a user gesture.
    await placeCaretAfter(page, "Original body.");
    await page.keyboard.type(" First try.");

    const retry = page.getByRole("button", { name: "Retry" });
    await expect(page.getByText("Save failed", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(retry).toBeVisible();

    // Unsaved text: closing the tab asks first. Dismissed, the page stays.
    const asked = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const dialog = await asked;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();

    // Newer text while failing: the retry stores it, not the text that failed.
    await placeCaretAfter(page, "First try.");
    await page.keyboard.type(" Second try.");
    await expect(retry).toBeVisible({ timeout: 15_000 });
    failing = 0;
    await retry.click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 15_000 });
    expect((await readNote(noteId)).markdown).toContain("First try. Second try.");

    // One more failure is retried on its own, with no typing and no click.
    failing = 1;
    await placeCaretAfter(page, "Second try.");
    await page.keyboard.type(" Third try.");
    await expect.poll(() => failing, { timeout: 15_000 }).toBe(0);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 15_000 });
    expect((await readNote(noteId)).markdown).toContain("Second try. Third try.");

    // Nothing unsaved: the tab closes without asking.
    let askedAgain = false;
    page.on("dialog", (d) => {
      askedAgain = true;
      void d.dismiss();
    });
    const closed = page.waitForEvent("close");
    await page.close({ runBeforeUnload: true });
    await closed;
    expect(askedAgain).toBe(false);
  });

  test("selecting a note in the explorer opens it", async ({ page }) => {
    const otherTitle = uniqueTitle("Other Note");
    const otherId = await seedNote(otherTitle, "# Other Note\n");

    try {
      await page.goto(`/vault/${noteId}`);
      await page.getByRole("link", { name: otherTitle }).click();

      await page.waitForURL(`**/vault/${otherId}`);
      await expectEditorText(page, /# Other Note/);
    } finally {
      await deleteNote(otherId);
    }
  });

  test("regenerate is gated behind an explicit overwrite warning", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    await page.getByRole("button", { name: "Regenerate" }).click();

    await expect(
      page.getByRole("heading", { name: "Regenerate this note" }),
    ).toBeVisible();
    await expect(page.getByText("This replaces your current version")).toBeVisible();

    // Cancel must leave the note untouched — no AI call, no overwrite.
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(
      page.getByRole("heading", { name: "Regenerate this note" }),
    ).toBeHidden();

    const stored = await readNote(noteId);
    expect(stored.markdown).toContain("Original body.");
  });
});
