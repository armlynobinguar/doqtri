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
  testUserId,
  uniqueTitle,
} from "./helpers";
import { activateWorkspace, createTeamWorkspace, deleteWorkspace } from "./teams";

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

test("holding the shortcut down makes one note", async ({ page }) => {
  await ready(page, "/vault");
  const bodies = await onCreate(page, async () => "send");
  await page.keyboard.down("ControlOrMeta");
  // Playwright sends every press after the first as a key repeat.
  for (let i = 0; i < 6; i += 1) await page.keyboard.down("n");
  await page.keyboard.up("n");
  await page.keyboard.up("ControlOrMeta");
  await expect(page.getByText(/^Created “/)).toBeVisible({ timeout: 15_000 });
  expect(bodies).toHaveLength(1);
});

test("another title from the server leaves the new note's title ready to be typed over", async ({ page }) => {
  await ready(page, "/vault");
  await onCreate(page, slowly);
  await page.keyboard.press("ControlOrMeta+n");
  await expect(titleBar(page)).toBeFocused();
  const expected = await titleBar(page).inputValue();
  const id = openId(page);
  // A teammate takes the title before the create gets there.
  ids.add(await seedNote(expected, "theirs\n"));
  await expect(page.getByText(/^Created “/)).toBeVisible({ timeout: 15_000 });
  await expect(titleBar(page)).not.toHaveValue(expected);
  const title = uniqueTitle("Typed over");
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(titleBar(page)).toHaveValue(title);
  await expect.poll(async () => (await readNote(id)).title, { timeout: 15_000 }).toBe(title);
});

test("a template refused part way: the notes that were made open, save and rename, and Retry makes the rest", async ({
  page,
}) => {
  await ready(page, "/vault/templates");
  let refuse = () => {};
  const held = new Promise<void>((resolve) => (refuse = resolve));
  const bodies = await onCreate(page, async (attempt) => {
    if (attempt !== 4) return "send";
    await held;
    return "refuse";
  });
  await page.getByTestId("template-freelancer-payments").click();
  await page.getByTestId("use-template").click();
  await expect(titleBar(page)).toBeVisible();
  await expect.poll(() => bodies.length, { timeout: 15_000 }).toBe(4);
  const [made, plain] = bodies.map((body) => body.id);

  // Typed in a note that is made already, though the vault does not know it yet.
  await row(page, made).click();
  await editableEditor(page);
  await setEditorSelection(page, -1);
  await page.keyboard.type("typed in a made note");
  const title = uniqueTitle("Made note");
  await titleBar(page).fill(title);
  refuse();
  await expect(page.getByText("The database said no")).toBeVisible();
  await expect(page).toHaveURL(/\/vault$/);
  await expect(row(page, made)).toHaveText(title, { timeout: 15_000 });
  await expect.poll(async () => (await readNote(made)).title, { timeout: 15_000 }).toBe(title);

  // Both are notes like any other: no "Someone else is editing", and the text goes out.
  await row(page, made).click();
  await expect(titleBar(page)).toHaveValue(title);
  await expectEditorText(page, /typed in a made note$/);
  await expect.poll(async () => (await readNote(made)).markdown, { timeout: 15_000 }).toMatch(/typed in a made note$/);
  await row(page, plain).click();
  await editableEditor(page);
  await setEditorSelection(page, -1);
  await page.keyboard.type("saved at once");
  await expect.poll(async () => (await readNote(plain)).markdown, { timeout: 15_000 }).toMatch(/saved at once$/);
  const renamed = uniqueTitle("Plain note");
  await titleBar(page).fill(renamed);
  await titleBar(page).press("Enter");
  await expect.poll(async () => (await readNote(plain)).title, { timeout: 15_000 }).toBe(renamed);
  await expect(page.getByText(/is editing this note/)).toHaveCount(0);

  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText(/^Created “.*” and 5 linked notes$/)).toBeVisible({ timeout: 30_000 });
  expect(new Set(bodies.map((body) => body.id)).size).toBe(6);
  await expect(page).toHaveURL(new RegExp(`/vault/${bodies[bodies.length - 1].id}$`));
  // The ones made before are as they were left.
  expect(await readNote(made)).toMatchObject({ title, markdown: expect.stringMatching(/typed in a made note$/) });
  expect(await readNote(plain)).toMatchObject({ title: renamed, markdown: expect.stringMatching(/saved at once$/) });
  await row(page, made).click();
  await expectEditorText(page, /typed in a made note$/);
});

test("a note made by a lost request, then refused, opens with what was typed and saves it", async ({ page }) => {
  await ready(page, "/vault");
  await onCreate(page, async (attempt) => (attempt === 1 ? "lose-answer" : "refuse"));
  await page.keyboard.press("ControlOrMeta+n");
  await expect(titleBar(page)).toBeFocused();
  const id = openId(page);
  await setEditorSelection(page, -1);
  await page.keyboard.type("made after all");
  await expect(page.getByText("The database said no")).toBeVisible({ timeout: 15_000 });
  await row(page, id).click({ timeout: 15_000 });
  await expectEditorText(page, /made after all$/);
  await expect.poll(async () => (await readNote(id)).markdown, { timeout: 15_000 }).toMatch(/made after all$/);
});

test("a new note stays listed while another one keeps the refresh waiting", async ({ page }) => {
  test.slow();
  await ready(page, "/vault");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const bodies = await onCreate(page, async (attempt) => {
    if (attempt > 1) await held;
    return "send";
  });
  await page.keyboard.press("ControlOrMeta+n");
  await page.keyboard.press("ControlOrMeta+n");
  await expect.poll(() => bodies.length).toBe(2);
  // Longer than a confirmed change waits for server data (CONFIRMED_TTL_MS).
  await page.waitForTimeout(22_000);
  await expect(row(page, bodies[0].id)).toBeVisible();
  release();
  await expect(page.getByRole("button", { name: /^Delete Untitled/ }).first()).toBeEnabled({ timeout: 15_000 });
  await expect(row(page, bodies[0].id)).toBeVisible();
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

test("New note while the vault is being refreshed, or on its way to another page, opens without a reload", async ({ page }) => {
  const title = uniqueTitle("Renamed first");
  const first = await seedNote(title, "first body\n");
  ids.add(first);
  await ready(page, `/vault/${first}`);
  await editableEditor(page);
  await onCreate(page, slowly);
  // Holds the refresh a rename asks for.
  let refreshing = false;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`**/vault/${first}?_rsc=*`, async (route) => {
    refreshing = true;
    await held;
    await route.continue();
  });
  await titleBar(page).fill(uniqueTitle("Renamed"));
  await titleBar(page).press("Enter");
  await expect.poll(() => refreshing).toBe(true);

  let id = "";
  const asked = watchNote(page, () => id);
  const posted = page.waitForRequest(CREATE);
  await page.keyboard.press("ControlOrMeta+n");
  await expect(titleBar(page)).toHaveValue(/^Untitled/, { timeout: 1_500 });
  id = ((await posted).postDataJSON() as { id: string }).id;
  await setEditorSelection(page, -1);
  await page.keyboard.type("during a refresh");
  answer();
  await expect(page).toHaveURL(new RegExp(`/vault/${id}$`));
  await expectEditorText(page, /during a refresh$/);
  expect(asked.map((r) => `${r.method()} ${r.url()}`)).toEqual([]);
  await expect.poll(async () => (await readNote(id))?.markdown, { timeout: 15_000 }).toMatch(/during a refresh$/);
  await page.goBack();
  await expectEditorText(page, /first body/);

  await expect(page.getByRole("button", { name: /^Delete Untitled/ }).first()).toBeEnabled({ timeout: 15_000 });
  await page.getByRole("button", { name: "Graph view" }).click();
  await page.keyboard.press("ControlOrMeta+n");
  await expect(titleBar(page)).toHaveValue(/^Untitled/);
  await setEditorSelection(page, -1);
  await page.keyboard.type("during a navigation");
  const second = openId(page);
  expect(second).not.toBe(id);
  await expect.poll(async () => (await readNote(second))?.markdown, { timeout: 15_000 }).toMatch(/during a navigation$/);
  await expectEditorText(page, /during a navigation$/);
  expect(await samePage(page)).toBe(true);
});

for (const [from, heading] of [
  ["/vault", "No note open"],
  ["/vault/graph", "Graph view"],
]) {
  test(`Back from a new note that is made and refreshed shows ${from} again, and Forward the note`, async ({ page }) => {
    await ready(page, from);
    await onCreate(page, async () => "send");
    const made = page.waitForResponse((response) => /\/vault\/[0-9a-f-]{36}\?_rsc=/.test(response.url()));
    await page.keyboard.press("ControlOrMeta+n");
    await expect(titleBar(page)).toBeFocused();
    await setEditorSelection(page, -1);
    await page.keyboard.type("still here");
    await made;
    await expect(page.getByRole("button", { name: /^Delete Untitled/ }).first()).toBeEnabled({ timeout: 15_000 });
    await page.waitForLoadState("networkidle");
    await expectEditorText(page, /still here$/);
    await page.goBack();
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await page.goForward();
    await expectEditorText(page, /still here$/);
    expect(await samePage(page)).toBe(true);
  });
}

for (const pause of [true, false]) {
  const pace = pause ? "one at a time" : "in quick succession";

  for (const to of ["the global mindmap", "another note"]) {
    test(`Back twice, ${pace}, from ${to}, opened before the new note was made, shows the page it was opened over`, async ({
      page,
    }) => {
      const title = uniqueTitle("Left for");
      const other = await seedNote(title, "other body\n");
      ids.add(other);
      await ready(page, "/vault/graph");
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await onCreate(page, async () => {
        await held;
        return "send";
      });
      await page.keyboard.press("ControlOrMeta+n");
      await expect(titleBar(page)).toBeFocused();
      const id = openId(page);
      if (to === "another note") {
        await row(page, other).click();
        await expectEditorText(page, /other body/);
      } else {
        await page.getByRole("button", { name: "Global mindmap" }).click();
        await expect(page.getByRole("heading", { name: "Global mindmap" })).toBeVisible();
      }
      release();
      await refreshedWith(page, id);
      await backTwiceToGraph(page, id, pause);
    });
  }

  test(`Back twice, ${pace}, after Forward to a note that was made meanwhile, and a refresh, shows the page it was opened over`, async ({
    page,
  }) => {
    const title = uniqueTitle("Renamed meanwhile");
    const other = await seedNote(title, "other body\n");
    ids.add(other);
    await ready(page, "/vault/graph");
    await onCreate(page, slowly);
    await page.keyboard.press("ControlOrMeta+n");
    await expect(titleBar(page)).toBeFocused();
    const id = openId(page);
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
    await refreshedWith(page, id);
    await page.goForward();
    await expect(titleBar(page)).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Global mindmap" }).click();
    await expect(page.getByRole("heading", { name: "Global mindmap" })).toBeVisible();
    const renamed = uniqueTitle("Renamed since");
    await page.getByRole("button", { name: `Rename ${title}` }).click();
    await page.getByRole("dialog").getByRole("textbox").fill(renamed);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: `Delete ${renamed}` })).toBeEnabled({ timeout: 15_000 });
    await page.waitForLoadState("networkidle");
    await backTwiceToGraph(page, id, pause);
  });
}

/** Waits until a refresh has brought the note `id`: its row can be acted on. */
async function refreshedWith(page: Page, id: string) {
  const item = page.locator("li").filter({ has: row(page, id) });
  await expect(item.getByRole("button", { name: /^Delete/ })).toBeEnabled({ timeout: 15_000 });
  await page.waitForLoadState("networkidle");
}

/** From the page after the new note `id` to the graph under it; with `pause`, seeing the note on the way. */
async function backTwiceToGraph(page: Page, id: string, pause: boolean) {
  if (pause) {
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/vault/${id}$`));
    await expect(titleBar(page)).toHaveValue(/^Untitled/);
    // Until Next has the note's own route for this entry, going back again is not the same case.
    await expect.poll(() => page.evaluate(() => JSON.stringify(history.state)), { timeout: 15_000 }).toContain(id);
    await page.goBack();
  } else {
    await page.evaluate(() => {
      history.back();
      setTimeout(() => history.back(), 50);
    });
  }
  await expect(page).toHaveURL(/\/vault\/graph$/);
  await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
  expect(await samePage(page)).toBe(true);
}

for (const { to, path, lands, click } of [
  // Signed in, home is the vault's own first page.
  { to: "Doqtri home", path: "/", lands: "/vault", click: (page: Page) => page.getByRole("link", { name: "Doqtri home" }).click() },
  {
    to: "an admin page",
    path: "/admin/promo",
    lands: "/admin/promo",
    click: async (page: Page) => {
      await page.getByTestId("ribbon-admin").click();
      await page.getByRole("menuitem", { name: "Promo entries" }).click();
    },
  },
]) {
  test(`${to}, opened from a new note as it is made, is not cancelled by the refresh, and Back shows the vault`, async ({
    page,
  }) => {
    await ready(page, "/vault/graph");
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await onCreate(page, async () => {
      await held;
      return "send";
    });
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    await page.route(
      (url) => url.pathname === path,
      async (route) => {
        await arrived;
        await route.continue();
      },
    );
    await page.keyboard.press("ControlOrMeta+n");
    await expect(titleBar(page)).toBeFocused();
    const answered = page.waitForResponse(CREATE);
    await click(page);
    release();
    await answered;
    // Long enough for a refresh that does not wait to go out.
    await page.waitForTimeout(1_500);
    arrive();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).toBe(lands);
    await page.goBack();
    await expect(titleBar(page)).toHaveValue(/^Untitled/);
    await expect(titleBar(page)).toBeVisible();
    await page.getByRole("button", { name: "Global mindmap" }).click();
    await expect(page.getByRole("heading", { name: "Global mindmap" })).toBeVisible();
  });
}

test("a modifier-click on Doqtri home opens a new tab and leaves the vault as it was", async ({ page, context }) => {
  await ready(page, "/vault/graph");
  const opened = context.waitForEvent("page");
  await page.getByRole("link", { name: "Doqtri home" }).click({ modifiers: ["ControlOrMeta"] });
  const tab = await opened;
  await expect.poll(() => new URL(tab.url()).pathname).toBe("/vault");
  await tab.close();
  await expect(page).toHaveURL(/\/vault\/graph$/);
  await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
});

/** Opens a seeded note and renames it, holding the refresh that asks for; returns what lets it through. */
async function renameWithRefreshHeld(page: Page, hash = "") {
  const first = await seedNote(uniqueTitle("Under refresh"), "first body\n");
  ids.add(first);
  await ready(page, `/vault/${first}${hash}`);
  if (hash) await page.getByRole("tab", { name: "Note" }).click();
  await editableEditor(page);
  let refreshing = false;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`**/vault/${first}?_rsc=*`, async (route) => {
    refreshing = true;
    await held;
    await route.continue();
  });
  await titleBar(page).fill(uniqueTitle("Renamed"));
  await titleBar(page).press("Enter");
  await expect.poll(() => refreshing).toBe(true);
  return answer;
}

test("New note during a refresh and a navigation both stays on screen, and its URL is pushed once the page is there", async ({
  page,
}) => {
  const answer = await renameWithRefreshHeld(page);
  const bodies = await onCreate(page, slowly);
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  let going = false;
  await page.route("**/vault/graph?_rsc=*", async (route) => {
    going = true;
    await held;
    await route.continue();
  });
  let id = "";
  const asked = watchNote(page, () => id);
  await page.getByRole("button", { name: "Graph view" }).click();
  await expect.poll(() => going).toBe(true);
  await page.keyboard.press("ControlOrMeta+n");
  await expect(titleBar(page)).toHaveValue(/^Untitled/, { timeout: 1_500 });
  await expect.poll(() => bodies.length).toBe(1);
  id = bodies[0].id;
  // In view, not under the loader of the page being fetched.
  await expect(page.locator('.z-20 > [role="status"]')).toHaveCount(0);
  await setEditorSelection(page, -1);
  await page.keyboard.type("over both");
  // The page commits once the refreshed layout is there too.
  arrive();
  answer();
  await expect(page).toHaveURL(new RegExp(`/vault/${id}$`));
  await page.keyboard.type(" and on");
  await expectEditorText(page, /over both and on$/);
  expect(asked.map((r) => `${r.method()} ${r.url()}`)).toEqual([]);
  await expect.poll(async () => (await readNote(id))?.markdown, { timeout: 15_000 }).toMatch(/over both and on$/);
  await expectEditorText(page, /over both and on$/);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
  expect(await samePage(page)).toBe(true);
});

/**
 * A new note over the graph view, its URL held back by a refresh (the one a
 * delete asks for). `answer` lets that through, `refuse` answers the create.
 */
async function waitingOverGraph(page: Page) {
  const title = uniqueTitle("Deleted");
  ids.add(await seedNote(title, "gone\n"));
  await ready(page, "/vault");
  await page.getByRole("button", { name: "Graph view" }).click();
  await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  let refreshing = false;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/vault/graph?_rsc=*", async (route) => {
    refreshing = true;
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: `Delete ${title}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete permanently" }).click();
  await expect.poll(() => refreshing).toBe(true);

  let refuse = () => {};
  const creating = new Promise<void>((resolve) => (refuse = resolve));
  await onCreate(page, async () => {
    await creating;
    return "refuse";
  });
  await page.keyboard.press("ControlOrMeta+n");
  await expect(titleBar(page)).toHaveValue(/^Untitled/, { timeout: 1_500 });
  await expect(page).toHaveURL(/\/vault\/graph$/);
  return { answer, refuse };
}

test("going to the page under a new note whose URL waits leaves the note, and its refusal takes the user nowhere", async ({
  page,
}) => {
  const { answer, refuse } = await waitingOverGraph(page);
  await page.getByRole("button", { name: "Graph view" }).click();
  answer();
  await expect(titleBar(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
  refuse();
  await expect(page.getByText("The database said no")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/vault\/graph$/);
  expect(await samePage(page)).toBe(true);
});

test("Back from a new note whose URL waits goes back, and its refusal takes the user nowhere", async ({ page }) => {
  const { answer, refuse } = await waitingOverGraph(page);
  await page.goBack();
  await expect(titleBar(page)).toHaveCount(0);
  answer();
  await expect(page).toHaveURL(/\/vault$/);
  await expect(page.getByRole("heading", { name: "No note open" })).toBeVisible();
  const entries = await page.evaluate(() => history.length);
  refuse();
  await expect(page.getByText("The database said no")).toBeVisible();
  await page.waitForTimeout(500);
  // Not pushed again: Forward still leads to the graph.
  expect(await page.evaluate(() => history.length)).toBe(entries);
  await page.goForward();
  await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
  expect(await samePage(page)).toBe(true);
});

test("on a phone: a new note opened from a comment's link shows the note, not the map", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const answer = await renameWithRefreshHeld(page, "#comment-00000000-0000-4000-8000-000000000000");
  await onCreate(page, slowly);
  await page.getByRole("button", { name: "New note" }).click();
  await expect(titleBar(page)).toHaveValue(/^Untitled/, { timeout: 1_500 });
  await expect(page.getByRole("tab", { name: "Note" })).toHaveAttribute("aria-selected", "true");
  await expect(noteEditor(page)).toBeVisible();
  answer();
  await expect(page.getByText(/^Created “/)).toBeVisible({ timeout: 15_000 });
});

test("text typed in a refused note that was made after all is saved without opening it, and a workspace switch keeps it", async ({
  page,
}) => {
  const team = await createTeamWorkspace(uniqueTitle("E2E Kept Text"), await testUserId());
  try {
    const teamName = (await serviceRest<{ name: string }[]>(`workspaces?id=eq.${team}&select=name`))[0].name;
    await ready(page, "/vault");
    await onCreate(page, async (attempt) => (attempt === 1 ? "lose-answer" : "refuse"));
    await page.keyboard.press("ControlOrMeta+n");
    await expect(titleBar(page)).toBeFocused();
    const id = openId(page);
    await setEditorSelection(page, -1);
    await page.keyboard.type("never reopened");
    await expect(page.getByText("The database said no")).toBeVisible({ timeout: 15_000 });
    await expect(row(page, id)).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("workspace-switcher").click();
    await page.getByTestId("workspace-option").filter({ hasText: teamName }).click();
    await expect(page.getByTestId("workspace-switcher")).toHaveAccessibleName(new RegExp(`Workspace: ${teamName}`));
    await expect.poll(async () => (await readNote(id)).markdown, { timeout: 15_000 }).toMatch(/never reopened$/);
  } finally {
    await deleteWorkspace(team);
  }
});

test("a workspace switch does not wait for a new note that is still being made, and its text is saved", async ({ page }) => {
  const teamName = uniqueTitle("E2E Switch Early");
  const team = await createTeamWorkspace(teamName, await testUserId());
  try {
    await ready(page, "/vault");
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const bodies = await onCreate(page, async () => {
      await held;
      return "send";
    });
    await page.keyboard.press("ControlOrMeta+n");
    await expect(titleBar(page)).toBeFocused();
    await setEditorSelection(page, -1);
    await page.keyboard.type("switched away");
    await page.getByTestId("workspace-switcher").click();
    await page.getByTestId("workspace-option").filter({ hasText: teamName }).click();
    await expect(page.getByTestId("workspace-switcher")).toHaveAccessibleName(new RegExp(`Workspace: ${teamName}`));
    await expect(page).toHaveURL(/\/vault$/);
    const id = bodies[0].id;
    await expect(row(page, id)).toHaveCount(0);
    release();
    await expect.poll(async () => (await readNote(id))?.markdown, { timeout: 15_000 }).toMatch(/switched away$/);
    await expect(page).toHaveURL(/\/vault$/);
    expect(await samePage(page)).toBe(true);
  } finally {
    await deleteWorkspace(team);
  }
});

test("a workspace switched in another tab shows here at once, though a new note is still being made", async ({ page }) => {
  const teamName = uniqueTitle("E2E Other Tab");
  const team = await createTeamWorkspace(teamName, await testUserId());
  try {
    await ready(page, "/vault");
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const bodies = await onCreate(page, async () => {
      await held;
      return "send";
    });
    await page.keyboard.press("ControlOrMeta+n");
    await expect(titleBar(page)).toBeFocused();
    await setEditorSelection(page, -1);
    await page.keyboard.type("other tab");
    await activateWorkspace(page.request, team);
    await page.getByRole("button", { name: "Graph view" }).click();
    await expect(page.getByTestId("workspace-switcher")).toHaveAccessibleName(new RegExp(`Workspace: ${teamName}`));
    await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
    release();
    const { id } = bodies[0];
    await expect.poll(async () => (await readNote(id))?.markdown, { timeout: 15_000 }).toMatch(/other tab$/);
    expect(await samePage(page)).toBe(true);
  } finally {
    await deleteWorkspace(team);
  }
});

test("a refresh asked for outside the note list waits for the new note too", async ({ page }) => {
  const user = await testUserId();
  const connection = `integration_connections?user_id=eq.${user}&provider=eq.qdit`;
  await serviceRest(connection, { method: "DELETE" });
  await serviceRest("integration_connections", {
    method: "POST",
    body: { user_id: user, provider: "qdit", subject: "e2e-new-note", status: "needs_reconnect" },
    prefer: "return=minimal",
  });
  try {
    await ready(page, "/vault/profile?tab=apps");
    let disconnected = () => {};
    const held = new Promise<void>((resolve) => (disconnected = resolve));
    await page.route("**/api/integrations/qdit/disconnect", async (route) => {
      await held;
      await route.fulfill({ json: { revoked_in_qdit: true } });
    });
    await page.getByTestId("qdit-disconnect").click();
    await page.getByTestId("qdit-disconnect-confirm").click();

    const bodies = await onCreate(page, slowly);
    let id = "";
    const asked = watchNote(page, () => id);
    await page.keyboard.press("ControlOrMeta+n");
    await expect(titleBar(page)).toHaveValue(/^Untitled/, { timeout: 1_500 });
    await expect.poll(() => bodies.length).toBe(1);
    id = bodies[0].id;
    await setEditorSelection(page, -1);
    await page.keyboard.type("through a disconnect");
    disconnected();
    await expect(page.getByText("qdit is disconnected.")).toBeVisible();
    await page.waitForTimeout(1_000);
    expect(asked.map((r) => `${r.method()} ${r.url()}`)).toEqual([]);
    expect(await samePage(page)).toBe(true);
    await expect.poll(async () => (await readNote(id))?.markdown, { timeout: 15_000 }).toMatch(/through a disconnect$/);
    await expectEditorText(page, /through a disconnect$/);
  } finally {
    await serviceRest(connection, { method: "DELETE" });
  }
});

test("Back to the URL of a refused note goes to the vault, also once its toast is closed", async ({ page }) => {
  await ready(page, "/vault");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const bodies = await onCreate(page, async () => {
    await held;
    return "refuse";
  });
  await page.keyboard.press("ControlOrMeta+n");
  await expect(titleBar(page)).toBeFocused();
  await expect.poll(() => bodies.length).toBe(1);
  await page.getByRole("button", { name: "Graph view" }).click();
  await expect(page.getByRole("heading", { name: "Graph view" })).toBeVisible();
  release();
  await expect(page.getByText("The database said no")).toBeVisible();
  await page.getByRole("button", { name: "Close toast" }).click();
  await expect(page.getByText("The database said no")).toHaveCount(0);
  // The refresh a refusal asks for, done before going back.
  await page.waitForLoadState("networkidle");
  await page.goBack();
  await expect(page).toHaveURL(/\/vault$/);
  await expect(page.getByRole("heading", { name: "No note open" })).toBeVisible();
  expect(await samePage(page)).toBe(true);
});
