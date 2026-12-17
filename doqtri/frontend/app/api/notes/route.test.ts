import { beforeEach, describe, expect, it, vi } from "vitest";

const ME = "00000000-0000-4000-8000-000000000003";
const PERSONAL = "10000000-0000-4000-8000-000000000001";
const TEAM = "10000000-0000-4000-8000-000000000002";

const session = { user: { id: ME } as { id: string } | null, cookie: undefined as string | undefined };

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: session.user } }) },
  }),
  createSupabaseAdminClient: () => ({}),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (session.cookie ? { value: session.cookie } : undefined) }),
}));

const workspaceForCreate = vi.fn();
vi.mock("@/lib/active-workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/active-workspace")>()),
  workspaceForCreate: (...args: unknown[]) => workspaceForCreate(...args),
}));

const insertWorkspaceDocument = vi.fn();
vi.mock("@/lib/workspace-docs", () => ({
  insertWorkspaceDocument: (...args: unknown[]) => insertWorkspaceDocument(...args),
  personalWorkspaceId: async () => PERSONAL,
}));

const { POST } = await import("./route");

const post = (body: unknown) =>
  POST(new Request("https://doqtri.test/api/notes", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  session.user = { id: ME };
  session.cookie = undefined;
  workspaceForCreate.mockReset();
  insertWorkspaceDocument.mockReset();
  insertWorkspaceDocument.mockResolvedValue({ id: "doc-1", title: "Plan" });
});

describe("POST /api/notes", () => {
  it("creates the note in the workspace the request names (WP-1.7)", async () => {
    workspaceForCreate.mockResolvedValue({ ok: true, workspaceId: TEAM });
    session.cookie = `${ME}.${PERSONAL}`;
    const res = await post({ title: "Plan", workspaceId: TEAM });
    expect(res.status).toBe(200);
    expect(workspaceForCreate).toHaveBeenCalledWith(expect.anything(), ME, { requested: TEAM, cookie: PERSONAL });
    expect(insertWorkspaceDocument.mock.calls[0][1]).toMatchObject({ userId: ME, workspaceId: TEAM, title: "Plan" });
  });

  it("passes the active workspace cookie when the request names none", async () => {
    workspaceForCreate.mockResolvedValue({ ok: true, workspaceId: TEAM });
    session.cookie = `${ME}.${TEAM}`;
    await post({});
    expect(workspaceForCreate).toHaveBeenCalledWith(expect.anything(), ME, { requested: undefined, cookie: TEAM });
  });

  it("ignores a cookie another account left in this browser", async () => {
    workspaceForCreate.mockResolvedValue({ ok: true, workspaceId: PERSONAL });
    session.cookie = `00000000-0000-4000-8000-000000000099.${TEAM}`;
    await post({});
    expect(workspaceForCreate).toHaveBeenCalledWith(expect.anything(), ME, { requested: undefined, cookie: null });
  });

  it("refuses a viewer and creates nothing (D-14)", async () => {
    workspaceForCreate.mockResolvedValue({ ok: false, status: 403, error: "viewer" });
    const res = await post({ workspaceId: TEAM });
    expect(res.status).toBe(403);
    expect(insertWorkspaceDocument).not.toHaveBeenCalled();
  });

  it("needs a session", async () => {
    session.user = null;
    expect((await post({})).status).toBe(401);
  });

  it("refuses a title that is not one line (DOQ-35), creating nothing", async () => {
    workspaceForCreate.mockResolvedValue({ ok: true, workspaceId: PERSONAL });
    for (const title of ["New\n## Injected", "New\r## X", "Tab\there", "Nul\u0000", "Del\u007f"]) {
      const res = await post({ title });
      expect(res.status, JSON.stringify(title)).toBe(400);
      expect((await res.json()).code).toBe("BAD_TITLE");
    }
    expect(insertWorkspaceDocument).not.toHaveBeenCalled();
  });

  it("starts the text without a `# <title>` line, blank or from a template (D-121)", async () => {
    workspaceForCreate.mockResolvedValue({ ok: true, workspaceId: PERSONAL });
    await post({ title: "Plan" });
    const blank = insertWorkspaceDocument.mock.calls[0][1].markdown as string;
    expect(blank.startsWith("## Overview\n")).toBe(true);
    expect(blank).not.toMatch(/^# /m);
    await post({ title: "Plan", body: "## Goals\nShip it\n" });
    expect(insertWorkspaceDocument.mock.calls[1][1].markdown).toBe("## Goals\nShip it\n");
  });

  it("still trims the whitespace around a title", async () => {
    workspaceForCreate.mockResolvedValue({ ok: true, workspaceId: PERSONAL });
    expect((await post({ title: "  Plan \n" })).status).toBe(200);
    expect(insertWorkspaceDocument.mock.calls[0][1]).toMatchObject({ title: "Plan" });
  });

  describe("with the browser's id (DOQ-95)", () => {
    const ID = "AAAAAAAA-1111-4111-8111-111111111111";

    it("creates the note under it", async () => {
      workspaceForCreate.mockResolvedValue({ ok: true, workspaceId: TEAM });
      expect((await post({ id: ID, workspaceId: TEAM })).status).toBe(200);
      expect(insertWorkspaceDocument.mock.calls[0][1]).toMatchObject({ id: ID.toLowerCase() });
    });

    it.each(["nope", "", 7, null, `${ID}0`])("refuses %j, which is not a UUID", async (id) => {
      const res = await post({ id });
      expect(res.status).toBe(400);
      expect(insertWorkspaceDocument).not.toHaveBeenCalled();
    });

    it("answers 409 for an id that is not theirs, without the note's title", async () => {
      workspaceForCreate.mockResolvedValue({ ok: true, workspaceId: TEAM });
      insertWorkspaceDocument.mockResolvedValue({ error: "Could not create the note. Try again.", idTaken: true });
      const res = await post({ id: ID });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "Could not create the note. Try again." });
    });

    it("refuses a viewer before looking at the id", async () => {
      workspaceForCreate.mockResolvedValue({ ok: false, status: 403, error: "You're a viewer" });
      expect((await post({ id: ID, workspaceId: TEAM })).status).toBe(403);
      expect(insertWorkspaceDocument).not.toHaveBeenCalled();
    });

    it("leaves the id to the database when none is named", async () => {
      workspaceForCreate.mockResolvedValue({ ok: true, workspaceId: TEAM });
      await post({ title: "Plan" });
      expect(insertWorkspaceDocument.mock.calls[0][1].id).toBeUndefined();
    });
  });
});
