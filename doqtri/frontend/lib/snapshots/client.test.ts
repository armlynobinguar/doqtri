import { afterEach, describe, expect, it, vi } from "vitest";
import { backfillSnapshot, captureSnapshot, describeStore, listStoredSnapshots, shouldCapture } from "@/lib/snapshots/client";

/* The vault's snapshot calls (DOQ-74): the request it sends and when it self-heals. */

const DOC = "84a0b0cf-e7d4-453d-a1bb-bf3e04a7738a";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("shouldCapture", () => {
  const base = { chainVersion: 3, upToDate: true, stored: [{ version: 1 }, { version: 2 }], tried: new Set<number>(), canWrite: true };

  it("captures the latest version when it is anchored, current and not stored", () => {
    expect(shouldCapture(base)).toBe(true);
  });

  it("does not when it is already stored", () => {
    expect(shouldCapture({ ...base, stored: [{ version: 3 }] })).toBe(false);
  });

  it("does not while the note has unanchored changes", () => {
    expect(shouldCapture({ ...base, upToDate: false })).toBe(false);
  });

  it("does not before the stored list is read, or when it can't be", () => {
    expect(shouldCapture({ ...base, stored: null })).toBe(false);
  });

  it("does not for an unanchored note, a reader, or a version already tried", () => {
    expect(shouldCapture({ ...base, chainVersion: null })).toBe(false);
    expect(shouldCapture({ ...base, canWrite: false })).toBe(false);
    expect(shouldCapture({ ...base, tried: new Set([3]) })).toBe(false);
  });
});

describe("requests", () => {
  it("capture sends only the action: the server reads the saved note itself", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true, state: "stored", version: 3, contentHash: "aa" }, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await captureSnapshot(DOC)).toMatchObject({ ok: true, version: 3 });
    expect(fetchMock).toHaveBeenCalledWith(`/api/notes/${DOC}/snapshots`, expect.objectContaining({ method: "POST", body: '{"action":"capture"}' }));
  });

  it("backfill sends the version and the text", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: false, state: "mismatch", version: 1, message: "no", error: "no" }, { status: 422 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await backfillSnapshot(DOC, 1, "# Old\n")).toMatchObject({ ok: false, state: "mismatch" });
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({
      action: "backfill",
      version: 1,
      markdown: "# Old\n",
    });
  });

  it("turns a network failure or a non-JSON answer into an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    expect(await captureSnapshot(DOC)).toMatchObject({ ok: false, state: "error" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 502 })));
    expect(await captureSnapshot(DOC)).toEqual({ ok: false, state: "error", message: "The server answered 502." });
  });

  it("lists stored versions, or null when they can't be read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ snapshots: [{ version: 2 }] })));
    expect(await listStoredSnapshots(DOC)).toEqual([{ version: 2 }]);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "x" }, { status: 503 })));
    expect(await listStoredSnapshots(DOC)).toBeNull();
  });
});

describe("describeStore", () => {
  it("says what happened", () => {
    expect(describeStore({ ok: true, state: "stored", version: 2, contentHash: "" }, "Snapshot")).toBe(
      "Snapshot: v2 stored, verified against chain",
    );
    expect(describeStore({ ok: true, state: "already-stored", version: 2, contentHash: "" }, "Snapshot")).toBe(
      "Snapshot: v2 was already stored",
    );
    expect(describeStore({ ok: false, state: "mismatch", message: "no match" }, "Snapshot")).toBe("no match");
  });
});
