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
    // Saves fail while `failing` is above 0, counting down per failed save;
    // a failing save waits for `gate` first. `landed` is every PUT let through.
    let failing = Infinity;
    let gate = Promise.resolve();
    const sent: string[] = [];
    const landed: string[] = [];
    await page.route(`**/api/notes/${noteId}`, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      const { markdown } = route.request().postDataJSON() as { markdown: string };
      sent.push(markdown);
      if (failing <= 0) {
        landed.push(markdown);
        return route.fallback();
      }
      failing -= 1;
      await gate;
      return route.abort("internetdisconnected");
    });
    await page.goto(`/vault/${noteId}`);
    await editableEditor(page);
    // Typed, not dispatched: Chrome only asks before unload after a user gesture.
    await placeCaretAfter(page, "Original body.");
    await page.keyboard.type(" First try.");

    const retry = page.getByRole("button", { name: "Retry saving" });
    // "Save failed · Retry", the button inside the status region.
    await expect(page.getByRole("status").filter({ has: retry })).toContainText("Save failed", { timeout: 15_000 });

    // Unsaved text: closing the tab asks first. Dismissed, the page stays.
    const asked = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const dialog = await asked;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();

    // Retry saves at once and leaves focus in the status bar, not on <body>.
    failing = 0;
    await retry.click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeFocused();
    expect((await readNote(noteId)).markdown).toContain("First try.");

    // Older text never lands after newer: A's save is held, B is typed, then
    // A fails. Only text holding B may reach the server from then on.
    let release!: () => void;
    gate = new Promise((resolve) => (release = resolve));
    failing = 1;
    const from = landed.length;
    await placeCaretAfter(page, "First try.");
    await page.keyboard.type(" Text A.");
    await expect.poll(() => sent.some((m) => m.includes("Text A."))).toBe(true);
    await page.keyboard.type(" Text B.");
    release();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 15_000 });
    expect(landed.length).toBeGreaterThan(from);
    for (const markdown of landed.slice(from)) expect(markdown).toContain("Text A. Text B.");
    expect((await readNote(noteId)).markdown).toContain("Text A. Text B.");

    // One more failure is retried on its own, with no typing and no click.
    failing = 1;
    await page.keyboard.type(" Third try.");
    await expect.poll(() => failing, { timeout: 15_000 }).toBe(0);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 15_000 });
    expect((await readNote(noteId)).markdown).toContain("Text B. Third try.");

    // Nothing unsaved: the tab closes without asking. A dialog here is
    // accepted so the failure shows on the flag, not as a timeout.
    let askedAgain = false;
    page.on("dialog", (d) => {
      askedAgain = true;
      void d.accept();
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
