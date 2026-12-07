import { describe, expect, it } from "vitest";
import { botLabel, shortBot } from "@/lib/github/bot-label";

/* Marking the bot's statuses (DOQ-76): only its own signature earns the label. */

const BOT = "GBOTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXA";
const PR = "https://github.com/acme/rocket/pull/12";

describe("botLabel", () => {
  it("labels a github-bot status the bot signed, with the PR and its checks", () => {
    expect(botLabel({ tool: "github-bot", signer: BOT, artifactRef: PR }, BOT)).toEqual({
      text: `auto-verified by GitHub (bot ${shortBot(BOT)})`,
      prUrl: PR,
      checksUrl: `${PR}/checks`,
    });
  });

  it("gives no label to the tool name without the bot's signature", () => {
    expect(botLabel({ tool: "github-bot", signer: "GOTHERXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX", artifactRef: PR }, BOT)).toBeNull();
    expect(botLabel({ tool: "github-bot", signer: null, artifactRef: PR }, BOT)).toBeNull();
  });

  it("gives none to the bot's address on another tool, without a bot configured, or without a PR link", () => {
    expect(botLabel({ tool: "manual", signer: BOT, artifactRef: PR }, BOT)).toBeNull();
    expect(botLabel({ tool: "github-bot", signer: BOT, artifactRef: PR }, null)).toBeNull();
    expect(botLabel({ tool: "github-bot", signer: BOT, artifactRef: "javascript:alert(1)" }, BOT)).toBeNull();
  });
});
