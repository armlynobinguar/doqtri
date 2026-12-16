import { describe, expect, it, vi } from "vitest";
import { NoResponseError } from "@/lib/no-response";
import { fetchVaultExport } from "./client";

const workspace = { id: "w/1", name: "Acme" };
const answer = (res: Response) => vi.fn<typeof fetch>().mockResolvedValue(res);
const zip = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "Content-Type": "application/zip", "X-Note-Count": "12", ...headers } });

describe("fetchVaultExport", () => {
  it("returns the zip, its name and how many notes it holds", async () => {
    const fetchImpl = answer(zip("PK"));
    const result = await fetchVaultExport(workspace, fetchImpl);
    expect(fetchImpl.mock.calls[0][0]).toBe("/api/workspaces/w%2F1/export");
    expect(await result.blob.text()).toBe("PK");
    expect(result.filename).toMatch(/^Acme - Doqtri \d{4}-\d\d-\d\d\.zip$/);
    expect(result.noteCount).toBe(12);
  });

  it("passes on the server's reason", async () => {
    const refused = answer(Response.json({ error: "There are no notes to export yet." }, { status: 409 }));
    await expect(fetchVaultExport(workspace, refused)).rejects.toThrow("There are no notes to export yet.");
  });

  it("does not save the sign-in page as a zip", async () => {
    const page = answer(new Response("<html>", { headers: { "Content-Type": "text/html" } }));
    await expect(fetchVaultExport(workspace, page)).rejects.toThrow("Sign in again");
  });

  it.each([
    ["no network", vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch"))],
    ["a gateway timeout", answer(new Response("timeout", { status: 504 }))],
    [
      "a connection dropped partway",
      answer(zip(new ReadableStream({ pull: (controller) => controller.error(new TypeError("terminated")) }))),
    ],
  ])("reports %s as no answer", async (_name, fetchImpl) => {
    await expect(fetchVaultExport(workspace, fetchImpl)).rejects.toBeInstanceOf(NoResponseError);
  });
});
