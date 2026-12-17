import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Paging through recent on-chain activity (DOQ-98), for passkey wallets and for classic accounts. */

type Row = { tx_hash: string; fn: string; created_at: string; document_id: string; status: string };

const db = vi.hoisted(() => ({ rows: [] as unknown[], down: false }));

/** chain_writes as PostgREST answers for it, for the calls the loader makes. */
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({
    from(table: string) {
      if (table === "documents") {
        return { select: () => ({ in: async () => ({ data: [{ id: "d", title: "Plan" }] }) }) };
      }
      let rows = [...(db.rows as Row[])];
      const orders: string[] = [];
      const query = {
        select: () => query,
        eq: () => query,
        or(filter: string) {
          const [, at, same, hash] =
            /^created_at\.lt\."(.+?)",and\(created_at\.eq\."(.+?)",tx_hash\.lt\.(\w+)\)$/.exec(filter) ?? [];
          expect(at).toBeTruthy();
          rows = rows.filter((r) => r.created_at < at || (r.created_at === same && r.tx_hash < hash));
          return query;
        },
        order(column: string, { ascending }: { ascending: boolean }) {
          expect(ascending).toBe(false);
          orders.push(column);
          return query;
        },
        async limit(n: number) {
          if (db.down) return { data: null, error: { message: "down" } };
          const key = (r: Row) => orders.map((column) => r[column as keyof Row]).join("|");
          return { data: rows.sort((a, b) => (key(a) < key(b) ? 1 : -1)).slice(0, n), error: null };
        },
      };
      return query;
    },
  }),
}));

const { createActivityPager } = await import("@/components/vault/activity-pager");

const PASSKEY = `C${"A".repeat(55)}`;
const CLASSIC = `G${"A".repeat(55)}`;

const write = (n: number, created_at = "2026-11-01T12:00:00.123456+00:00"): Row => ({
  tx_hash: String(n).padStart(64, "0"),
  fn: "anchor",
  created_at,
  document_id: "d",
  status: "confirmed",
});
const writes = (count: number) => Array.from({ length: count }, (_, i) => write(i + 1));

/** Horizon's transactions feed for an account with `count` of them. */
function horizon(count: number) {
  return vi.fn(async (input: string) => {
    const params = new URL(input).searchParams;
    const before = Number(params.get("cursor") ?? Infinity);
    const records = Array.from({ length: count }, (_, i) => count - i)
      .filter((n) => n < before)
      .slice(0, Number(params.get("limit")))
      .map((n) => ({
        hash: `tx${n}`,
        created_at: "2026-11-01T12:00:00Z",
        successful: true,
        operation_count: 1,
        paging_token: String(n),
      }));
    return new Response(JSON.stringify({ _embedded: { records } }));
  });
}

/** Every page's hashes, from the first to the one with nothing after it. */
async function walk(address: string) {
  const pager = createActivityPager(address);
  const pages: string[][] = [];
  for (let page = 1; ; page += 1) {
    await pager.goTo(page);
    const { data, error } = pager.getState();
    if (error || data?.page !== page) throw new Error(`page ${page} did not load`);
    pages.push(data.entries.map((entry) => entry.hash));
    if (!data.hasNext) return pages;
  }
}

beforeEach(() => {
  db.rows = [];
  db.down = false;
});
afterEach(() => void vi.unstubAllGlobals());

describe("recent activity pages", () => {
  it.each([
    [0, [0]],
    [5, [5]],
    [6, [5, 1]],
    [10, [5, 5]],
    [12, [5, 5, 2]],
  ])("reaches all of %i entries once, and stops, for both kinds of wallet", async (count, sizes) => {
    db.rows = writes(count); // All written at the same moment.
    const passkey = await walk(PASSKEY);
    expect(passkey.map((page) => page.length)).toEqual(sizes);
    expect(new Set(passkey.flat()).size).toBe(count);

    vi.stubGlobal("fetch", horizon(count));
    const classic = await walk(CLASSIC);
    expect(classic.map((page) => page.length)).toEqual(sizes);
    expect(new Set(classic.flat()).size).toBe(count);
  });

  it("goes back to the same page, whatever landed since", async () => {
    db.rows = writes(12);
    const pager = createActivityPager(PASSKEY);
    for (const page of [1, 2]) await pager.goTo(page);
    const second = pager.getState().data!.entries;
    await pager.goTo(3);
    db.rows = [...writes(12), write(99, "2026-11-02T12:00:00+00:00")];
    await pager.goTo(2);
    expect(pager.getState().data!.entries).toEqual(second);
    // Page 1 shows the new one, and page 2 then follows from what page 1 shows.
    await pager.goTo(1);
    const first = pager.getState().data!.entries;
    expect(first[0].hash).toBe(write(99).tx_hash);
    await pager.goTo(2);
    // 99, 12, 11, 10, 9 | 8, …
    expect(pager.getState().data!.entries[0].hash).toBe(write(8).tx_hash);
  });

  it("keeps the page on screen when the next one fails, and retries that one", async () => {
    db.rows = writes(7);
    const pager = createActivityPager(PASSKEY);
    await pager.goTo(1);
    const shown = pager.getState().data;
    db.down = true;
    await pager.goTo(2);
    expect(pager.getState()).toMatchObject({ data: shown, busy: false, error: "Activity couldn't be loaded right now." });
    db.down = false;
    await pager.retry();
    expect(pager.getState()).toMatchObject({ error: null, data: { page: 2, hasNext: false } });
    expect(pager.getState().data!.entries).toHaveLength(2);
  });

  it("a refresh wins over a page turn that answers after it", async () => {
    const answer = horizon(12);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.stubGlobal("fetch", async (input: string) => {
      if (input.includes("cursor=")) await held;
      return answer(input);
    });
    const pager = createActivityPager(CLASSIC);
    await pager.goTo(1);
    const turn = pager.goTo(2);
    await pager.goTo(1);
    release();
    await turn;
    expect(pager.getState()).toMatchObject({ busy: false, data: { page: 1 } });
    await pager.goTo(2);
    expect(pager.getState().data!.entries.map((entry) => entry.hash)).toEqual(["tx7", "tx6", "tx5", "tx4", "tx3"]);
  });

  it("an account not on the ledger yet has nothing, not an error", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
    const pager = createActivityPager(CLASSIC);
    await pager.goTo(1);
    expect(pager.getState()).toMatchObject({ error: null, data: { entries: [], hasNext: false } });
  });
});
