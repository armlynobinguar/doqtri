import { Address, Keypair, scValToNative } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { botAccess, botAddress, statusArgs, submitBotStatus } from "@/lib/github/bot";

/* The GitHub bot's signer (DOQ-76): what it submits, and what it refuses. */

const BOT = Keypair.random();
const URL = "https://github.com/acme/rocket/pull/12";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("botAddress", () => {
  it("is the public key of DOQTRI_GITHUB_BOT_SECRET, or null", () => {
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", "");
    expect(botAddress()).toBeNull();
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", BOT.secret());
    expect(botAddress()).toBe(BOT.publicKey());
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", "not-a-secret");
    expect(botAddress()).toBeNull();
  });
});

describe("statusArgs", () => {
  it("encodes set_node_status_as(signer, doc, node, status, github-bot, PR url)", () => {
    const args = statusArgs(BOT.publicKey(), "doc-1", "h2", { status: "Verified", artifactRef: URL });
    expect(Address.fromScVal(args[0]).toString()).toBe(BOT.publicKey());
    expect(args.slice(1).map((a) => scValToNative(a))).toEqual(["doc-1", "h2", ["Verified"], "github-bot", URL]);
  });
});

describe("submitBotStatus", () => {
  it("signs only set_node_status_as, as the bot", async () => {
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", BOT.secret());
    const submit = vi.fn(async () => "f".repeat(64));
    expect(await submitBotStatus("doc-1", "h2", { status: "Built", artifactRef: URL }, "Planned", submit)).toBe("f".repeat(64));
    const [kp, fn] = submit.mock.calls[0] as unknown as [Keypair, string];
    expect(kp.publicKey()).toBe(BOT.publicKey());
    expect(fn).toBe("set_node_status_as");
  });

  it("refuses a downgrade before signing anything", async () => {
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", BOT.secret());
    const submit = vi.fn(async () => "f".repeat(64));
    await expect(submitBotStatus("doc-1", "h2", { status: "Built", artifactRef: URL }, "Verified", submit)).rejects.toThrow(/never moves/);
    expect(submit).not.toHaveBeenCalled();
  });

  it("sends one write at a time, so two never share the bot account's sequence", async () => {
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", BOT.secret());
    let inFlight = 0;
    let most = 0;
    const submit = vi.fn(async () => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight--;
      return "f".repeat(64);
    });
    await Promise.all([
      submitBotStatus("doc-1", "h1", { status: "Built", artifactRef: URL }, null, submit),
      submitBotStatus("doc-1", "h2", { status: "Verified", artifactRef: URL }, null, submit),
    ]);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
  });

  it("retries once a write the network didn't include, but never a contract refusal", async () => {
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", BOT.secret());
    const flaky = vi.fn().mockRejectedValueOnce(new Error("not in a ledger yet")).mockResolvedValueOnce("a".repeat(64));
    expect(await submitBotStatus("doc-1", "h2", { status: "Built", artifactRef: URL }, null, flaky, 0)).toBe("a".repeat(64));
    expect(flaky).toHaveBeenCalledTimes(2);
    const { ChainCallRefused } = await import("@/lib/stellar/server-signer");
    const refused = vi.fn().mockRejectedValue(new ChainCallRefused("not an editor", 10));
    await expect(submitBotStatus("doc-1", "h2", { status: "Built", artifactRef: URL }, null, refused, 0)).rejects.toThrow(/not an editor/);
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("needs the key", async () => {
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", "");
    await expect(submitBotStatus("doc-1", "h2", { status: "Built", artifactRef: URL }, null, vi.fn())).rejects.toThrow(/not set/);
  });
});

describe("botAccess", () => {
  const reads = (workspace: string | null, editor: boolean, fail = false) =>
    ({
      readDocWorkspace: async () => {
        if (fail) throw new Error("rpc down");
        return workspace;
      },
      readIsEditor: async () => editor,
    }) as never;

  it("is ok only for a note in an on-chain workspace that made the bot an editor", async () => {
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", BOT.secret());
    expect(await botAccess("doc", reads("ws-1", true))).toEqual({ ok: true, workspaceId: "ws-1" });
    expect(await botAccess("doc", reads("ws-1", false))).toEqual({ ok: false, reason: "not-editor" });
    expect(await botAccess("doc", reads(null, true))).toEqual({ ok: false, reason: "no-workspace" });
    expect(await botAccess("doc", reads("ws-1", true, true))).toEqual({ ok: false, reason: "unreachable" });
  });

  it("is never ok without the bot's key", async () => {
    vi.stubEnv("DOQTRI_GITHUB_BOT_SECRET", "");
    expect(await botAccess("doc", reads("ws-1", true))).toEqual({ ok: false, reason: "no-bot" });
  });
});
