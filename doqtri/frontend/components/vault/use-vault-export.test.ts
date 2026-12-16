import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SaveState } from "@/components/vault/status-bar";
import { saveSettled } from "@/components/vault/use-vault-export";

/** An export reads what the server has, so it first waits for the open note's save. */
describe("saveSettled", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it.each<[SaveState, boolean]>([
    ["idle", true],
    ["saved", true],
    ["error", false],
  ])("answers at once when the note is %s", async (state, settled) => {
    await expect(saveSettled(() => state)).resolves.toBe(settled);
  });

  it("waits for a save under way", async () => {
    let state: SaveState = "saving";
    const result = saveSettled(() => state);
    await vi.advanceTimersByTimeAsync(500);
    state = "saved";
    await vi.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toBe(true);
  });

  it("gives up on one that does not finish", async () => {
    const result = saveSettled(() => "saving", 1_000);
    await vi.advanceTimersByTimeAsync(1_100);
    await expect(result).resolves.toBe(false);
  });
});
