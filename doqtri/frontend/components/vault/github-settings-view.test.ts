import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeliveryList } from "@/components/vault/github-settings-view";

/* The recent deliveries log (DOQ-76), rendered to static markup. */

describe("DeliveryList", () => {
  it("shows each delivery's event, result and node moves, with the bot's transaction", () => {
    const html = renderToStaticMarkup(
      createElement(DeliveryList, {
        deliveries: [
          {
            deliveryId: "72d3162e-cc78-11e3-81ab-4c9367dc0958",
            repo: "acme/rocket",
            event: "pull_request",
            action: "closed",
            receivedAt: "2026-12-06T12:00:00Z",
            status: "applied",
            detail: "PR #12 merged",
            outcome: [{ doc: "d", node: "h2", pr: 12, status: "Verified", result: "applied", tx: "e".repeat(64), reason: "Building → Verified, signed by the GitHub bot" }],
          },
          {
            deliveryId: "82d3162e-cc78-11e3-81ab-4c9367dc0958",
            repo: "acme/rocket",
            event: "status",
            action: null,
            receivedAt: "2026-12-06T12:01:00Z",
            status: "queued",
            detail: "status success on aaaaaaa",
            outcome: [{ doc: "d", node: "h3", pr: 13, status: "Built", result: "queued", reason: "no status → Built, waiting for the owner (not-editor)" }],
          },
        ],
      }),
    );
    expect(html.match(/data-testid="github-delivery"/g)).toHaveLength(2);
    expect(html).toContain("pull_request.closed · acme/rocket");
    expect(html).toContain("h2 (PR #12): applied");
    expect(html).toContain(`https://stellar.expert/explorer/testnet/tx/${"e".repeat(64)}`);
    expect(html).toContain("waiting for the owner");
  });
});
