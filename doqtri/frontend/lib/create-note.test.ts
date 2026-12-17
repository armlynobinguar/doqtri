import { afterEach, describe, expect, it, vi } from "vitest";
import { createNote, untilAnswered } from "./create-note";
import { NoResponseError } from "./no-response";

const note = { id: "11111111-1111-4111-8111-111111111111", title: "Untitled", markdown: "## A\n", workspaceId: "ws" };
const answer = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe("createNote", () => {
  it("names the browser's id, and returns the title the server gave", async () => {
    answer(200, { id: note.id, title: "Untitled 2" });
    expect(await createNote(note)).toEqual({ title: "Untitled 2" });
    const init = vi.mocked(fetch).mock.calls[0][1]!;
    expect(JSON.parse(init.body as string)).toEqual({
      id: note.id,
      title: "Untitled",
      body: "## A\n",
      workspaceId: "ws",
    });
  });

  it("throws the server's refusal", async () => {
    answer(403, { error: "You're a viewer" });
    await expect(createNote(note)).rejects.toThrow("You're a viewer");
  });

  it("tells a lost answer from a refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(createNote(note)).rejects.toBeInstanceOf(NoResponseError);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 504 })));
    await expect(createNote(note)).rejects.toBeInstanceOf(NoResponseError);
  });
});

describe("untilAnswered", () => {
  it("sends again after each lost answer, and stops at any answer", async () => {
    const wait = vi.fn(async () => {});
    const send = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new NoResponseError())
      .mockRejectedValueOnce(new NoResponseError())
      .mockResolvedValueOnce("made");
    expect(await untilAnswered(send, wait)).toBe("made");
    expect(wait.mock.calls).toEqual([[1], [2]]);

    const refused = vi.fn(async () => Promise.reject(new Error("no")));
    await expect(untilAnswered(refused, wait)).rejects.toThrow("no");
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
