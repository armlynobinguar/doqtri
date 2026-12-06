import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoreResult } from "@/lib/snapshots/store";

/*
 * /api/notes/<id>/snapshots (DOQ-74) with Supabase and the store mocked:
 * who may call it, what it passes to the store, and how results map to
 * HTTP. The store's own checks are in lib/snapshots/store.test.ts.
 */

const DOC = "30000000-0000-4000-8000-000000000010";
const ME = "00000000-0000-4000-8000-000000000003";

const mocks = vi.hoisted(() => ({
  user: { id: "00000000-0000-4000-8000-000000000003" } as { id: string } | null,
  member: { ok: true, doc: { id: "", workspace_id: "", user_id: "", markdown: "# Saved\n" }, role: "editor" } as unknown,
  memberArgs: [] as unknown[],
  capture: vi.fn(),
  backfill: vi.fn(),
  list: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } }),
  createSupabaseAdminClient: () => ({}),
}));

vi.mock("@/lib/workspace-docs", () => ({
  loadMemberDocument: async (_admin: unknown, params: unknown) => {
    mocks.memberArgs.push(params);
    return mocks.member;
  },
}));

vi.mock("@/lib/snapshots/store", () => ({
  MAX_SNAPSHOT_BYTES: 1_048_576,
  captureLatest: mocks.capture,
  backfillVersion: mocks.backfill,
  listSnapshots: mocks.list,
}));

const context = (id = DOC) => ({ params: Promise.resolve({ id }) }) as never;

async function post(body: unknown, id = DOC) {
  const { POST } = await import("./route");
  return POST(new Request("http://localhost/api/notes/x/snapshots", { method: "POST", body: JSON.stringify(body) }), context(id));
}

beforeEach(() => {
  mocks.user = { id: ME };
  mocks.member = { ok: true, doc: { id: DOC, workspace_id: "w", user_id: ME, markdown: "# Saved\n" }, role: "editor" };
  mocks.memberArgs = [];
  mocks.capture.mockReset().mockResolvedValue({ ok: true, state: "stored", version: 3, contentHash: "aa".repeat(32) });
  mocks.backfill.mockReset().mockResolvedValue({ ok: true, state: "stored", version: 1, contentHash: "bb".repeat(32) });
  mocks.list.mockReset().mockResolvedValue([]);
});

describe("POST capture", () => {
  it("captures the note as Supabase holds it, never text from the request", async () => {
    const res = await post({ action: "capture", markdown: "# Something else\n" });
    expect(res.status).toBe(201);
    expect(mocks.capture).toHaveBeenCalledWith(expect.objectContaining({ docId: DOC, userId: ME, markdown: "# Saved\n" }));
    expect(mocks.memberArgs[0]).toMatchObject({ docId: DOC, minRole: "editor", columns: "markdown" });
  });

  it("answers 200 when the version was already stored", async () => {
    mocks.capture.mockResolvedValue({ ok: true, state: "already-stored", version: 3, contentHash: "aa".repeat(32) });
    expect((await post({ action: "capture" })).status).toBe(200);
  });

  it("answers 409 when the saved note is not the anchored text", async () => {
    mocks.capture.mockResolvedValue({ ok: false, state: "not-current", version: 3, message: "not v3" });
    const res = await post({ action: "capture" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "not v3", state: "not-current" });
  });
});

describe("POST backfill", () => {
  it("passes the version and the file's text to the store", async () => {
    const res = await post({ action: "backfill", version: 1, markdown: "# Old\n" });
    expect(res.status).toBe(201);
    expect(mocks.backfill).toHaveBeenCalledWith(expect.objectContaining({ docId: DOC, userId: ME, version: 1, markdown: "# Old\n" }));
  });

  it("answers 422 for a file whose hash is not that version's", async () => {
    mocks.backfill.mockResolvedValue({ ok: false, state: "mismatch", version: 1, message: "no match" });
    expect((await post({ action: "backfill", version: 1, markdown: "# Nope\n" })).status).toBe(422);
  });

  it.each([
    [{ action: "backfill", version: 0, markdown: "x" }],
    [{ action: "backfill", version: 1.5, markdown: "x" }],
    [{ action: "backfill", version: "1", markdown: "x" }],
    [{ action: "backfill", version: 1 }],
    [{ action: "delete" }],
    [{}],
  ])("refuses a malformed request %j", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.backfill).not.toHaveBeenCalled();
  });

  it("refuses an oversized body before loading the note", async () => {
    const res = await post({ action: "backfill", version: 1, markdown: "x".repeat(2_100_000) });
    expect(res.status).toBe(413);
    expect(mocks.memberArgs).toEqual([]);
  });
});

describe("who may store", () => {
  it("needs a signed-in user", async () => {
    mocks.user = null;
    expect((await post({ action: "capture" })).status).toBe(401);
  });

  it("refuses a viewer with READ_ONLY", async () => {
    mocks.member = { ok: false, reason: "forbidden", role: "viewer" };
    const res = await post({ action: "capture" });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "READ_ONLY" });
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("answers 404 for a note the caller is not a member of, or a bad id", async () => {
    mocks.member = { ok: false, reason: "not_found" };
    expect((await post({ action: "capture" })).status).toBe(404);
    expect((await post({ action: "capture" }, "not-a-uuid")).status).toBe(404);
  });
});

describe("statusOf", () => {
  it("maps every store result", async () => {
    const { statusOf } = await import("./route");
    const failed = (state: string) => ({ ok: false, state, message: "" }) as StoreResult;
    expect(statusOf({ ok: true, state: "stored", version: 1, contentHash: "" })).toBe(201);
    expect(statusOf({ ok: true, state: "already-stored", version: 1, contentHash: "" })).toBe(200);
    expect(statusOf(failed("mismatch"))).toBe(422);
    expect(statusOf(failed("unknown-version"))).toBe(404);
    expect(statusOf(failed("not-anchored"))).toBe(409);
    expect(statusOf(failed("history-incomplete"))).toBe(409);
    expect(statusOf(failed("too-large"))).toBe(413);
    expect(statusOf(failed("unreachable"))).toBe(503);
    expect(statusOf(failed("error"))).toBe(500);
  });
});

describe("GET", () => {
  it("lists stored versions without text", async () => {
    mocks.list.mockResolvedValue([{ version: 2, contentHash: "aa".repeat(32), source: "anchor", createdAt: "2026-12-06" }]);
    const { GET } = await import("./route");
    const res = await GET(new Request("http://localhost"), context());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ snapshots: [{ version: 2, contentHash: "aa".repeat(32), source: "anchor", createdAt: "2026-12-06" }] });
  });

  it("answers 503 when the table can't be read", async () => {
    mocks.list.mockResolvedValue(null);
    const { GET } = await import("./route");
    expect((await GET(new Request("http://localhost"), context())).status).toBe(503);
  });
});
