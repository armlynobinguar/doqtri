import { expect, test, type Locator, type Page } from "@playwright/test";
import { deleteNote, fakeMindmap, seedNote, uniqueTitle } from "./helpers";

/*
 * The app's motion (WP-4.9, DOQ-92 to DOQ-94). Frames are read by holding the
 * animations a click starts at a set time, so a slow machine sees the same ones.
 */

type Box = { left: number; right: number; top: number; bottom: number };

const box = (target: Locator): Promise<Box> =>
  target.evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return { left, right, top, bottom };
  });

/** Clicks, then holds the animations `moving` and its children start at `ms`. Resolves with how many there were. */
async function clickAndHold(target: Locator, moving: string, ms: number): Promise<number> {
  return target.evaluate(
    async (el, [selector, at]) => {
      (el as HTMLElement).click();
      for (let frame = 0; frame < 20; frame++) {
        await new Promise(requestAnimationFrame);
        const running = document.querySelector(selector)?.getAnimations() ?? [];
        for (const animation of running) {
          animation.pause();
          animation.currentTime = at;
        }
        if (running.length) return running.length;
      }
      return 0;
    },
    [moving, ms] as const,
  );
}

const finish = (page: Page) => page.evaluate(() => document.getAnimations().forEach((a) => a.playState === "paused" && a.finish()));

const expectOn = async (pill: Locator, item: Locator) =>
  expect
    .poll(async () => {
      const [a, b] = [await box(pill), await box(item)];
      return Math.max(...(["left", "right", "top", "bottom"] as const).map((edge) => Math.abs(a[edge] - b[edge])));
    })
    .toBeLessThan(1);

test.describe("motion", () => {
  let noteId: string;

  test.beforeAll(async () => {
    const title = uniqueTitle("Motion");
    noteId = await seedNote(title, `# ${title}\n\nBody.\n`, fakeMindmap(title, [{ label: "One", children: ["Two"] }]));
  });

  test.afterAll(async () => {
    await deleteNote(noteId);
  });

  test("a switch's knob stretches inside its track and lands round, both ways", async ({ page }) => {
    await page.goto(`/vault/${noteId}/mindmap`);
    await page.getByRole("button", { name: "Customize" }).click();
    await page.getByRole("button", { name: "Links", exact: true }).click();
    const track = page.getByRole("switch").first();
    const knob = track.locator('[data-slot="switch-thumb"]');

    for (let turn = 0; turn < 2; turn++) {
      const before = await box(knob);
      expect(before.right - before.left).toBeCloseTo(before.bottom - before.top, 0);

      expect(await clickAndHold(track, '[role="switch"] [data-slot="switch-thumb"]', 70)).toBeGreaterThan(0);
      const [mid, rail] = [await box(knob), await box(track)];
      expect(mid.right - mid.left).toBeGreaterThan(before.right - before.left + 4);
      expect(mid.left).toBeGreaterThanOrEqual(rail.left);
      expect(mid.right).toBeLessThanOrEqual(rail.right);

      await finish(page);
      const after = await box(knob);
      expect(after.right - after.left).toBeCloseTo(after.bottom - after.top, 0);
      expect(Math.abs(after.left - before.left)).toBeGreaterThan(10);
    }
  });

  test("a menu grows out of the button that opened it and leaves when closed", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    const trigger = page.getByTestId("ribbon-profile");
    const menu = page.locator('[data-slot="dropdown-menu-content"]');
    await expect(async () => {
      expect(await clickAndHold(trigger, '[data-slot="dropdown-menu-content"]', 30)).toBeGreaterThan(0);
    }).toPass();

    const small = await box(menu);
    await finish(page);
    const full = await box(menu);
    expect(small.right - small.left).toBeLessThan((full.right - full.left) * 0.95);
    // Opens right of the ribbon, lined up with the button's foot: that corner stays put.
    expect(Math.abs(small.left - full.left)).toBeLessThan(4);
    expect(Math.abs(small.bottom - full.bottom)).toBeLessThan(4);
    expect(Math.abs(full.bottom - (await box(trigger)).bottom)).toBeLessThan(4);

    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  });

  test("closing a dialog, it and the backdrop only fade out, and never flash back", async ({ page }) => {
    await page.goto(`/vault/${noteId}`);
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      await page.getByRole("button", { name: "Settings", exact: true }).click({ timeout: 2_000 });
      await expect(dialog).toBeVisible({ timeout: 2_000 });
    }).toPass();
    for (const part of ["overlay", "content"]) {
      await expect(page.locator(`[data-slot="dialog-${part}"]`)).toHaveCSS("opacity", "1");
    }

    // Once its exit animation is over, each part must stay invisible until it is removed.
    const left = await dialog.evaluate(async (el) => {
      const parts = ["overlay", "content"].map((part) => document.querySelector(`[data-slot="dialog-${part}"]`)!);
      el.querySelector<HTMLElement>('[data-slot="dialog-close"]')!.click();
      while (!parts.every((part) => part.hasAttribute("data-closed"))) await new Promise(requestAnimationFrame);
      return parts.map((part) => {
        const [exit] = part.getAnimations();
        exit.pause();
        exit.currentTime = Number(exit.effect!.getComputedTiming().endTime) + 1;
        return getComputedStyle(part).opacity;
      });
    });
    expect(left).toEqual(["0", "0"]);
  });

  test("the tab pill's front edge leads, and it stays on the active tab", async ({ page }) => {
    await page.goto("/vault/profile");
    const list = page.locator('[data-slot="tabs-list"]').first();
    const pill = list.locator('[data-slot="glide-pill"]');
    const account = page.getByTestId("profile-tab-account");
    const preferences = page.getByTestId("profile-tab-preferences");
    await expect(pill).toBeVisible();
    await expectOn(pill, account);

    // In dark mode too, the active label is brighter than the others.
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    const color = (tab: Locator) => tab.evaluate((el) => getComputedStyle(el).color);
    await expect.poll(async () => (await color(account)) !== (await color(preferences))).toBe(true);

    const start = await box(pill);
    expect(await clickAndHold(preferences, '[data-slot="tabs-list"] [data-slot="glide-pill"]', 80)).toBeGreaterThan(0);
    const right = await box(pill);
    expect(right.right - start.right).toBeGreaterThan(right.left - start.left + 20);

    // Turned around mid-glide: from where it is, with the other edge leading.
    expect(await clickAndHold(account, '[data-slot="tabs-list"] [data-slot="glide-pill"]', 0)).toBeGreaterThan(0);
    expect(Math.abs((await box(pill)).right - right.right)).toBeLessThan(2);
    await finish(page);
    await expectOn(pill, account);

    await preferences.click();
    await expectOn(pill, preferences);
    // Stacked icon-over-label tabs, then back: it follows the layout.
    await page.setViewportSize({ width: 390, height: 800 });
    await expectOn(pill, preferences);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expectOn(pill, preferences);
    await preferences.evaluate((el) => el.append(" and more"));
    await expectOn(pill, preferences);
  });

  test("before React runs, the active tab is already marked", async ({ page }) => {
    // The streamed HTML reveals itself with inline scripts; the app's own never arrive.
    await page.route("**/_next/static/**/*.js*", (route) => route.abort());
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/demo/welcome");
    const note = page.getByRole("tab", { name: "Note" });
    await expect(note).toBeVisible();
    await expect(page.locator('[data-slot="glide-pill"]')).toBeHidden();
    const background = (tab: Locator) => tab.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await background(note)).not.toBe(await background(page.getByRole("tab", { name: "Map" })));
  });

  test("the ribbon's pill glides down to the account button and goes where nothing is active", async ({ page }) => {
    await page.goto("/vault/graph");
    const ribbon = page.getByRole("navigation", { name: "Primary" });
    const pill = ribbon.locator('[data-slot="glide-pill"]');
    await expectOn(pill, ribbon.getByRole("button", { name: "Graph view" }));

    await ribbon.getByTestId("ribbon-profile").click();
    await page.getByTestId("open-profile").click();
    await page.waitForURL("**/vault/profile");
    await expectOn(pill, ribbon.getByTestId("ribbon-profile"));
    await expect(ribbon.locator("[data-active]")).toHaveCount(1);

    // No route in reach has nothing active once loaded, so take the mark away.
    await ribbon.getByTestId("ribbon-profile").evaluate((el) => el.removeAttribute("data-active"));
    await expect(pill).toBeHidden();
  });

  test.describe("a skeleton", () => {
    /** The GitHub page with its list held back until `release()`. */
    async function openWaiting(page: Page): Promise<() => void> {
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/api/github/connections*", async (route) => {
        await held;
        const connections = ["one", "two", "three", "four"].map((name) => ({ id: name, repo: `acme/${name}`, setup: null }));
        await route.fulfill({ json: { bot: null, connections, deliveries: [] } });
      });
      await page.goto("/vault/workspace/github");
      await expect(page.getByRole("status").filter({ hasText: "Loading repositories" })).toBeVisible();
      // What the handoff looked like the moment the content arrived.
      await page.evaluate(() => {
        new MutationObserver((_, observer) => {
          const row = document.querySelector('[data-testid="github-repo"]');
          if (!row) return;
          observer.disconnect();
          const button = row.querySelector("button")!;
          const { left, top, width, height } = button.getBoundingClientRect();
          const list = document.querySelector('[data-slot="skeleton-list"]');
          (window as unknown as { __handoff: unknown }).__handoff = {
            clickable: button.contains(document.elementFromPoint(left + width / 2, top + height / 2)),
            skeleton: list ? (list.closest("[inert][aria-hidden=true]") ? "inert" : "live") : "gone",
          };
        }).observe(document.body, { subtree: true, childList: true });
      });
      return release;
    }
    const handoff = (page: Page) => page.evaluate(() => (window as unknown as { __handoff: unknown }).__handoff);

    test("hands over under one sweep, with the content usable at once", async ({ page }) => {
      const release = await openWaiting(page);
      release();
      await expect(page.getByTestId("github-repo")).toHaveCount(4);
      expect(await handoff(page)).toEqual({ clickable: true, skeleton: "inert" });

      await expect(page.locator('[data-slot="skeleton-list"]')).toHaveCount(0);
      const content = page.locator('[data-slot="skeleton-handoff"] > *');
      await expect(content).toHaveCount(1);
      await expect(content).toHaveCSS("mask-image", "none");
    });

    test("is simply replaced with reduced motion on, and nothing glides", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      const release = await openWaiting(page);
      release();
      await expect(page.getByTestId("github-repo")).toHaveCount(4);
      expect(await handoff(page)).toEqual({ clickable: true, skeleton: "gone" });

      await page.goto("/vault/profile");
      const pill = page.locator('[data-slot="tabs-list"] [data-slot="glide-pill"]').first();
      const wallet = page.getByTestId("profile-tab-wallet");
      await expect(pill).toBeVisible();
      await wallet.click();
      await expectOn(pill, wallet);
      const slowest = await pill.evaluate((el) => Math.max(...getComputedStyle(el).transitionDuration.split(",").map(parseFloat)));
      expect(slowest).toBeLessThan(0.001);
    });
  });
});
