import { test, expect, type Page } from "@playwright/test";
import {
  deleteNote,
  editableEditor,
  fakeMindmap,
  seedNote,
  serviceRest,
  setEditorSelection,
  uniqueTitle,
} from "./helpers";
import { OPENAI_STUB_MINDMAP_THEME } from "./openai-stub/config";

/*
 * The live mindmap beside the editor (DOQ-31): the heading tree of the text
 * being typed, drawn on a canvas. The canvas itself is opaque to the DOM, so
 * these read the outline the pane keeps for screen readers, which is built
 * from the same tree the canvas draws.
 */

const ids: string[] = [];

test.afterEach(async () => {
  while (ids.length) await deleteNote(ids.pop()!);
});

const pane = (page: Page) => page.getByTestId("live-mindmap");
const outline = (page: Page) => page.getByTestId("live-mindmap-outline");

test.describe("live mindmap", () => {
  test("a new heading becomes a node a moment after typing, with no save", async ({ page }) => {
    const id = await seedNote(uniqueTitle("Live map"), "# Live\n\n## Goals\n");
    ids.push(id);
    await page.goto(`/vault/${id}`);
    await editableEditor(page);
    await expect(pane(page)).toBeVisible();
    await expect(pane(page).locator("canvas")).toBeVisible();
    await expect(outline(page)).toContainText("Goals");

    const saves: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "PUT" && new URL(request.url()).pathname.startsWith("/api/notes/")) saves.push(request.url());
    });
    await setEditorSelection(page, -1);
    await page.keyboard.type("## Risks");
    const typed = Date.now();
    await expect(outline(page)).toContainText("Risks", { timeout: 2_000 });
    // Rebuilt from the live text after a 250ms pause: well before the
    // debounced save (700ms) has even started.
    expect(Date.now() - typed).toBeLessThan(1_000);
    expect(saves).toEqual([]);
  });

  test("an empty note shows how to grow the tree", async ({ page }) => {
    const id = await seedNote(uniqueTitle("Empty map"), "Just prose.\n");
    ids.push(id);
    await page.goto(`/vault/${id}`);
    await expect(pane(page)).toContainText("add a ## Heading to grow the tree", { ignoreCase: true });
  });

  test("the pane can be hidden, and stays hidden after a reload", async ({ page }) => {
    const id = await seedNote(uniqueTitle("Toggle map"), "# Toggle\n\n## One\n");
    ids.push(id);
    await page.goto(`/vault/${id}`);
    await editableEditor(page);
    await expect(pane(page)).toBeVisible();

    const editorWidth = () => page.getByTestId("note-editor").evaluate((el) => el.getBoundingClientRect().width);
    const split = await editorWidth();

    await page.getByRole("button", { name: "Hide mindmap" }).click();
    await expect(pane(page)).toHaveCount(0);
    await expect.poll(editorWidth).toBeGreaterThan(split + 100);

    await page.reload();
    await editableEditor(page);
    await expect(pane(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Show mindmap" })).toHaveAttribute("aria-pressed", "false");

    await page.getByRole("button", { name: "Show mindmap" }).click();
    await expect(pane(page)).toBeVisible();
  });

  test("with a stored concept map, the live heading tree is still the default", async ({ page }) => {
    const title = uniqueTitle("Concept live");
    const markdown = `# ${title}\n\n## Heading Only\n`;
    const id = await seedNote(title, markdown, fakeMindmap(title, [{ label: "Stored Theme", children: ["Stored Child"] }]));
    ids.push(id);
    // The note moves on after its map was built: the stored hash no longer
    // matches, so the server reads the map as stale.
    await serviceRest(`documents?id=eq.${id}`, {
      method: "PATCH",
      body: { markdown: `${markdown}\nWritten after the map.\n` },
      prefer: "return=minimal",
    });
    await page.goto(`/vault/${id}`);
    await editableEditor(page);

    await expect(pane(page).getByRole("tab", { name: "Headings" })).toHaveAttribute("aria-selected", "true");
    await expect(outline(page)).toContainText("Heading Only");
    await expect(outline(page)).not.toContainText("Stored Theme");

    await pane(page).getByRole("tab", { name: "Concept map" }).click();
    await expect(outline(page)).toContainText("Stored Theme");
    await expect(outline(page)).toContainText("Stored Child");
    await expect(pane(page).getByText("Note has changed")).toBeVisible();
    await expect(pane(page).getByRole("button", { name: "Rebuild mindmap" })).toBeVisible();
  });

  test("a rebuild from the Concept map view shows in it and in the right panel, without a reload", async ({ page }) => {
    const title = uniqueTitle("Concept rebuild");
    const id = await seedNote(
      title,
      `# ${title}\n\n## Heading Only\n\nSome text.\n`,
      fakeMindmap(title, [{ label: "Stored Theme", children: ["Stored Child"] }]),
    );
    ids.push(id);
    await page.goto(`/vault/${id}`);
    await editableEditor(page);
    await page.getByRole("tab", { name: "Mindmap", exact: true }).click();
    const panel = page.getByTestId("right-panel");
    await expect(panel.getByText("Stored Theme")).toBeVisible();

    let loads = 0;
    page.on("load", () => loads++);
    await pane(page).getByRole("tab", { name: "Concept map" }).click();
    await pane(page).getByRole("button", { name: "Rebuild mindmap" }).click();
    await expect(page.getByText("Mindmap rebuilt")).toBeVisible({ timeout: 30_000 });

    // One rebuilt map, held by the workspace: both views show it.
    await expect(outline(page)).toContainText(OPENAI_STUB_MINDMAP_THEME);
    await expect(outline(page)).not.toContainText("Stored Theme");
    await expect(pane(page).getByText("Up to date")).toBeVisible();
    await expect(panel.getByText(OPENAI_STUB_MINDMAP_THEME).first()).toBeVisible();
    await expect(panel.getByText("Stored Theme")).toHaveCount(0);
    expect(loads).toBe(0);
  });

  test("a note without a stored map has nothing to switch to", async ({ page }) => {
    const id = await seedNote(uniqueTitle("No concept"), "# No concept\n\n## A\n");
    ids.push(id);
    await page.goto(`/vault/${id}`);
    await expect(pane(page)).toBeVisible();
    await expect(pane(page).getByRole("tab", { name: "Concept map" })).toHaveCount(0);
  });

  test("a pinch over the map zooms the map, never the page, even past its zoom limit", async ({ page }) => {
    const id = await seedNote(uniqueTitle("Pinch map"), "# Pinch\n\n## One\n\n## Two\n\n## Three\n");
    ids.push(id);
    await page.goto(`/vault/${id}`);
    await editableEditor(page);
    const canvas = pane(page).locator("canvas");
    await expect(canvas).toBeVisible();
    // Let the first layout settle and be framed, which sets the zoom-out floor.
    await page.waitForTimeout(3_000);

    // A trackpad pinch reaches the page as a ctrl+wheel. Count the ones the
    // map let through to the browser, which would zoom the whole page. The
    // pinches are counted on the way down: d3-zoom stops the ones it handles
    // from bubbling, so only a pinch it let go reaches the bubbling listener.
    type Counts = { pinches: number; leaked: number };
    await page.evaluate(() => {
      const w = window as unknown as Counts;
      w.pinches = 0;
      w.leaked = 0;
      window.addEventListener(
        "wheel",
        (event) => {
          if (event.ctrlKey) w.pinches += 1;
        },
        { capture: true },
      );
      window.addEventListener("wheel", (event) => {
        if (event.ctrlKey && !event.defaultPrevented) w.leaked += 1;
      });
    });
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.down("Control");
    // Pinch out far past the floor. d3-zoom claims the rest of a pinch that
    // reaches the limit; the one that leaked was the NEXT pinch, started at
    // the limit (a new wheel gesture begins after 150ms without one).
    for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 120);
    await page.waitForTimeout(300);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(300);
    // And the map still zooms back in.
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -120);
    await page.keyboard.up("Control");

    const counts = await page.evaluate(() => {
      const { pinches, leaked } = window as unknown as Counts;
      return { pinches, leaked };
    });
    // Chromium may coalesce wheel events, so only the leak count is exact.
    expect(counts.pinches).toBeGreaterThan(10);
    expect(counts.leaked).toBe(0);
  });
});
