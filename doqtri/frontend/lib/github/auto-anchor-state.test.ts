import { describe, expect, it } from "vitest";
import { autoAnchorState } from "@/lib/github/auto-anchor-state";

/* Settings → GitHub's auto-anchor state (DOQ-76). */

const base = { bot: "GBOT", registryEditors: true, personal: false, botIsEditor: false };

describe("autoAnchorState", () => {
  it("is enabled once the bot is an on-chain editor, available before", () => {
    expect(autoAnchorState({ ...base, botIsEditor: true })).toBe("enabled");
    expect(autoAnchorState(base)).toBe("available");
  });

  it("falls back to one-tap confirms for a personal workspace", () => {
    expect(autoAnchorState({ ...base, personal: true, botIsEditor: true })).toBe("personal");
  });

  it("is unavailable without a bot key or registry workspaces", () => {
    expect(autoAnchorState({ ...base, bot: null })).toBe("unavailable");
    expect(autoAnchorState({ ...base, registryEditors: false })).toBe("unavailable");
  });

  it("says so when the ledger couldn't be read", () => {
    expect(autoAnchorState({ ...base, botIsEditor: null })).toBe("unknown");
  });
});
