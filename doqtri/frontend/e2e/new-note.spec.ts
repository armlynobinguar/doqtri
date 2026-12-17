import { expect, test, type Page, type Request } from "@playwright/test";
import {
  deleteNote,
  editableEditor,
  editorText,
  expectEditorText,
  noteEditor,
  readNote,
  seedNote,
  serviceRest,
  setEditorSelection,
  uniqueTitle,
} from "./helpers";

/*
 * A new note opens at once, before the server answers (DOQ-95). POST
 * /api/notes is held back or refused here to see what the vault does
 * meanwhile: the URL is the note's own, nothing asks the server for it, and
 * whatever is typed lands once it exists.
 */

const CREATE = "**/api/notes";
const DELAY_MS = 3_000;

const ids = new Set<string>();

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  for (const id of ids) await deleteNote(id);
  ids.clear();
});

/** Answers POST /api/notes with `handle`; the browser's ids are remembered for clean-up. */
async function onCreate(page: Page, handle: (attempt: number) => Promise<"send" | "refuse" | "lose" | "lose-answer">) {
  const bodies: { id: string; title: string }[] = [];
  await page.route(CREATE, async (route) => {
    const body = route.request().postDataJSON() as { id: string; title: string };
    bodies.push(body);
    ids.add(body.id);
    const answer = await handle(bodies.length);
    if (answer === "refuse") return route.fulfill({ status: 500, json: { error: "The database said no" } });
    if (answer === "lose") return route.abort();
    const response = await route.fetch();
    if (answer === "lose-answer") return route.abort();
    return route.fulfill({ response });
  });
  return bodies;
}

const slowly = async () => {
  await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
  return "send" as const;
};

/** Every request that names the note: its route, its row, its lock, a save or a rename. */
function watchNote(page: Page, id: () => string): Request[] {
  const seen: Request[] = [];
  page.on("request", (request) => {
    if (id() && (request.url() + (request.postData() ?? "")).includes(id()) && !/\/api\/notes$/.test(request.url())) {
      seen.push(request);
    }
  });
  return seen;
}

const openId = (page: Page) => new URL(page.url()).pathname.split("/")[2] ?? "";
const titleBar = (page: Page) => page.getByTestId("note-title");
const row = (page: Page, id: string) => page.locator(`[data-note-link="${id}"]`).first();

/** Waits for the vault to answer keys and clicks. */
async function ready(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("button", { name: "New note" })).toBeEnabled();
  await page.waitForLoadState("networkidle");
  // Gone if the page is ever loaded again.
  await page.evaluate(() => ((window as unknown as { __same?: boolean }).__same = true));
}

const samePage = (page: Page) => page.evaluate(() => (window as unknown as { __same?: boolean }).__same === true);

for (const from of ["/vault", "/vault/graph", "/vault/profile"]) {
  test(`from ${from}: the note is there at once, and a title and text typed while it is made are kept`, async ({ page }) => {
    await ready(page, from);
    await onCreate(page, slowly);
    let id = "";
    const asked = watchNote(page, () => id);

    const start = Date.now();
    await page.keyboard.press("ControlOrMeta+n");
    await expect(titleBar(page)).toBeVisible({ timeout: 1_500 });
    const took = Date.now() - start;
    id = openId(page);
    await expect(row(page, id)).toBeVisible({ timeout: 500 });
    expect(took).toBeLessThan(1_000);
    await expect(page.getByTestId("note-loading")).toHaveCount(0);
    await expect(page.locator('.z-20 > [role="status"]')).toHaveCount(0);

    // The title is ready to be typed over; Enter moves on to the text.
    const title = uniqueTitle("Typed early");
    await page.keyboard.type(title);
    await page.keyboard.press("Enter");
    await expect(row(page, id)).toHaveText(title);
    await expect(page.getByRole("button", { name: `Delete ${title}` })).toBeDisabled();
    await page.getByRole("tab", { name: "Mindmap" }).click();
    await expect(page.getByRole("button", { name: "Open full mindmap" })).toBeDisabled();
    await setEditorSelection(page, -1);
    await page.keyboard.type("typed before it existed");
    await expect(noteEditor(page)).toContainText("typed before it existed");
    expect(Date.now() - start).toBeLessThan(DELAY_MS);
    expect(asked.map((r) => `${r.method()} ${r.url()}`)).toEqual([]);

    await expect(page.getByText(`Created “${title}”`)).toBeVisible();
    await expect.poll(async () => (await readNote(id))?.title).toBe(title);
    await expect.poll(async () => (await readNote(id)).markdown).toContain("typed before it existed");
    // Served now, in place: no reload, and the row can be acted on.
    await expect(page.getByRole("button", { name: `Delete ${title}` })).toBeEnabled();
    await expect(page.getByRole("link", { name: "Open full mindmap" })).toBeVisible();
    expect(await samePage(page)).toBe(true);
    await expectEditorText(page, /typed before it existed$/);

    await page.reload();
    await expect(titleBar(page)).toHaveValue(title);
    await editableEditor(page);
    await expectEditorText(page, /typed before it existed$/);
  });
}

test("over another note: back, forward and other pages work while it is made, and the text left in it is saved", async ({
  page,
}) => {
  const title = uniqueTitle("Open first");
  const first = await seedNote(title, "first body\n");
  ids.add(first);
  await ready(page, `/vault/${first}`);
  await editableEditor(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await onCreate(page, async () => {
    await held;
    return "send";
  });

  let id = "";
  const asked = watchNote(page, () => id);
  await page.getByRole("button", { name: "New note" }).click();
  await expect(titleBar(page)).toHaveValue(/^Untitled/);
  id = openId(page);
  await editableEditor(page);
  await setEditorSelection(page, -1);
  await page.keyboard.type("left early");

  await page.goBack();
  await expectEditorText(page, /first body/);
  await page.goForward();
  await expectEditorText(page, /left early$/);
  // A half-typed title counts as typed when the note is left.
  const renamed = uniqueTitle("Half typed");
  await titleBar(page).fill(renamed);
  await page.goBack();
  await expectEditorText(page, /first body/);
  await expect(row(page, id)).toHaveText(renamed);

  // To a page of its own, which lists it too, and back by its row.
  await page.getByRole("button", { name: "Graph view" }).click();
  await expect(page).toHaveURL(/\/vault\/graph$/);
  await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
  await expect(titleBar(page)).toHaveCount(0);
  await row(page, id).click();
  await expectEditorText(page, /left early$/);
  await expect(page.getByRole("heading", { name: "Graph view" })).toBeHidden();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
  await expect(page).toHaveTitle(/^Graph/);
  expect(asked.map((r) => `${r.method()} ${r.url()}`)).toEqual([]);

  release();
  await expect.poll(async () => (await readNote(id))?.markdown, { timeout: 15_000 }).toMatch(/left early$/);
  await expect.poll(async () => (await readNote(id)).title).toBe(renamed);
  await row(page, id).click();
  await expectEditorText(page, /left early$/);
  await editableEditor(page);
  await setEditorSelection(page, -1);
  await page.keyboard.type(" and more");
  await expect.poll(async () => (await readNote(id)).markdown, { timeout: 15_000 }).toMatch(/left early and more$/);
  await expect(page.getByTestId("edit-conflict-banner")).toHaveCount(0);
  expect(await samePage(page)).toBe(true);
});

test("two quick New notes are two notes", async ({ page }) => {
  await ready(page, "/vault");
  const bodies = await onCreate(page, async () => "send");
  await page.keyboard.press("ControlOrMeta+n");
  await page.keyboard.press("ControlOrMeta+n");
  await expect.poll(() => bodies.length).toBe(2);
  const [a, b] = bodies.map((body) => body.id);
  expect(a).not.toBe(b);
  await expect(page).toHaveURL(new RegExp(`/vault/${b}$`));
  await expect.poll(async () => Boolean((await readNote(a)) && (await readNote(b)))).toBe(true);
  await expect(page.getByRole("button", { name: /^Delete Untitled/ }).first()).toBeEnabled();
  expect((await readNote(a)).title).not.toBe((await readNote(b)).title);
  await expect(titleBar(page)).toHaveValue((await readNote(b)).title);
});

test("a template with linked notes opens at once, and all of it is made", async ({ page }) => {
  await ready(page, "/vault/templates");
  const bodies = await onCreate(page, async () => "send");
  await page.getByTestId("template-freelancer-payments").click();
  await page.getByTestId("use-template").click();
  await expect(titleBar(page)).toBeVisible({ timeout: 1_500 });
  const id = openId(page);
  await expect(page.getByText(/^Created “.*” and 5 linked notes$/)).toBeVisible({ timeout: 30_000 });
  expect(bodies).toHaveLength(6);
  expect(bodies[5].id).toBe(id);
  const note = await readNote(id);
  for (const body of bodies.slice(0, 5)) {
    expect(note.markdown).toContain(`[[${(await readNote(body.id)).title}]]`);
  }
  await expectEditorText(page, note.markdown);
});

test("a refused note is taken back, and Retry opens it with what was typed", async ({ page }) => {
  await ready(page, "/vault");
  const bodies = await onCreate(page, async (attempt) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    return attempt === 1 ? "refuse" : "send";
  });
  await page.keyboard.press("ControlOrMeta+n");
  await expect(titleBar(page)).toBeFocused();
  const id = openId(page);
  await setEditorSelection(page, -1);
  await page.keyboard.type("not lost");
  const title = uniqueTitle("Kept title");
  // Still in the field, half typed, when the refusal comes.
  await titleBar(page).fill(title);

  await expect(page.getByText("The database said no")).toBeVisible();
  await expect(page).toHaveURL(/\/vault$/);
  await expect(page.getByRole("heading", { name: "No note open" })).toBeVisible();
  await expect(row(page, id)).toHaveCount(0);
  await expect(titleBar(page)).toHaveCount(0);
  expect(await readNote(id)).toBeUndefined();

  await page.getByRole("button", { name: "Retry" }).click();
  await expect(titleBar(page)).toHaveValue(title);
  await expect(page).toHaveURL(new RegExp(`/vault/${id}$`));
  await expectEditorText(page, /not lost$/);
  await expect.poll(async () => (await readNote(id))?.title, { timeout: 15_000 }).toBe(title);
  await expect.poll(async () => (await readNote(id)).markdown, { timeout: 15_000 }).toMatch(/not lost$/);
  expect(bodies.map((body) => body.id)).toEqual([id, id]);
  await expect(page.getByText("The database said no")).toHaveCount(0);
});

test("a lost answer leaves the note open and is asked again, without a second note", async ({ page }) => {
  await ready(page, "/vault");
  const bodies = await onCreate(page, async (attempt) => (["lose", "lose-answer"] as const)[attempt - 1] ?? "send");
  await page.keyboard.press("ControlOrMeta+n");
  await expect(titleBar(page)).toBeFocused();
  const id = openId(page);
  await setEditorSelection(page, -1);
  await page.keyboard.type("through the blip");
  await expect(page.getByText(/^Could not reach doqtri, so/)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/vault/${id}$`));

  await expect(page.getByText(/^Created “/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/^Could not reach doqtri, so/)).toHaveCount(0);
  expect(new Set(bodies.map((body) => body.id))).toEqual(new Set([id]));
  expect(bodies.length).toBeGreaterThanOrEqual(3);
  expect(await serviceRest<unknown[]>(`documents?id=eq.${id}&select=id`)).toHaveLength(1);
  await expect.poll(async () => (await readNote(id)).markdown, { timeout: 15_000 }).toMatch(/through the blip$/);
  expect(await editorText(page)).toMatch(/through the blip$/);
});

test("on a phone: the note opens at once, without the keyboard, and text typed meanwhile is kept", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, "/vault");
  await onCreate(page, slowly);
  const start = Date.now();
  await page.getByRole("button", { name: "New note" }).click();
  await expect(titleBar(page)).toBeVisible({ timeout: 1_500 });
  expect(Date.now() - start).toBeLessThan(1_500);
  await expect(titleBar(page)).not.toBeFocused();
  const id = openId(page);
  await editableEditor(page);
  await setEditorSelection(page, -1);
  await page.keyboard.type("from the phone");
  expect(Date.now() - start).toBeLessThan(DELAY_MS);
  await expect.poll(async () => (await readNote(id))?.markdown, { timeout: 15_000 }).toMatch(/from the phone$/);
});
