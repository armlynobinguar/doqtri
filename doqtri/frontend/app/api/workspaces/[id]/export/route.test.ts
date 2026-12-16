import { randomBytes } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportNote } from "@/lib/vault-export/manifest";

/*
 * GET /api/workspaces/<id>/export (WP-1.7) with Supabase mocked: who may
 * export, and what they get. The zip's contents and the paging have their
 * own tests in lib/vault-export.
 */

const ME = "00000000-0000-4000-8000-000000000003";
const TEAM = "10000000-0000-4000-8000-000000000002";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  workspaces: [] as { id: string; name: string; role: string }[],
  notes: [] as unknown[],
  loadError: null as Error | null,
  loaded: [] as string[],
  adminUsed: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
  createSupabaseAdminClient: () => {
    state.adminUsed = true;
    return {};
  },
}));
vi.mock("@/lib/active-workspace", () => ({ listMyWorkspaces: async () => state.workspaces }));
vi.mock("@/lib/vault-export/load", () => ({
  loadExportNotes: async (_client: unknown, workspaceId: string) => {
    state.loaded.push(workspaceId);
    if (state.loadError) throw state.loadError;
    return state.notes;
  },
}));

const { GET } = await import("./route");

const get = (id = TEAM) =>
  GET(new Request(`https://doqtri.test/api/workspaces/${id}/export`), { params: Promise.resolve({ id }) });

const note = (title: string, markdown: string): ExportNote => ({
  id: title,
  title,
  markdown,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
});

beforeEach(() => {
  state.user = { id: ME };
  state.workspaces = [{ id: TEAM, name: "Acme team", role: "viewer" }];
  state.notes = [note("Plan", "## Now\n"), note("Pricing", "See [[Plan]].\n")];
  state.loadError = null;
  state.loaded = [];
  state.adminUsed = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET export", () => {
  it("gives a member, even a viewer, every note as a zip", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/zip");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="Acme team - Doqtri \d{4}-\d\d-\d\d\.zip"/);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Note-Count")).toBe("2");
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(strFromU8(files["Plan.md"])).toBe("## Now\n");
    expect(Object.keys(files)).toHaveLength(3);
  });

  it("sends a zip larger than one chunk whole", async () => {
    const big = randomBytes(300_000).toString("base64");
    state.notes = [note("Big", big)];
    const files = unzipSync(new Uint8Array(await (await get()).arrayBuffer()));
    expect(strFromU8(files["Big.md"])).toBe(big);
  });

  it("reads with the caller's own client, never the service role", async () => {
    await get();
    expect(state.adminUsed).toBe(false);
  });

  it("needs a signed-in user", async () => {
    state.user = null;
    expect((await get()).status).toBe(401);
    expect(state.loaded).toEqual([]);
  });

  it("answers 404 for a workspace the caller is not in, without reading it", async () => {
    const res = await get("10000000-0000-4000-8000-000000000009");
    expect(res.status).toBe(404);
    expect(state.loaded).toEqual([]);
  });

  it("says so when there is nothing to export", async () => {
    state.notes = [];
    const res = await get();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "There are no notes to export yet." });
  });

  it("answers an error, not part of a zip, when the notes cannot be read", async () => {
    state.loadError = new Error("secret database detail");
    const res = await get();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret");
  });
});
