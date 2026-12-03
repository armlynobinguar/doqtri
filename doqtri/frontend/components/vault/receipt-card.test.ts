import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const toasts = vi.hoisted(() => [] as [string, string][]);
vi.mock("sonner", () => ({
  toast: {
    info: (text: string) => toasts.push(["info", text]),
    success: (text: string) => toasts.push(["success", text]),
    error: (text: string) => toasts.push(["error", text]),
  },
}));

const { announceWrite, PENDING_TOAST, ReceiptCard } = await import("@/components/vault/receipt-card");
type Receipt = import("@/components/vault/receipt-card").Receipt;

/*
 * The ship panel's receipt for a write the relay answered 202 for (DOQ-5):
 * "sent" with a Pending badge, not a confirmed version. Rendered to static
 * markup, since the unit tests run in Node without a DOM.
 */

const txHash = "ab".repeat(32);
const render = (receipt: Receipt) =>
  renderToStaticMarkup(createElement(ReceiptCard, { receipt, onCopyHash: () => {} }));

describe("ReceiptCard", () => {
  it("a pending write: says sent, shows the Pending badge and no version", () => {
    const html = render({ txHash, pending: true, kind: "register", contentHash: "11".repeat(32) });
    expect(html).toContain("Registered: sent");
    expect(html).toContain('data-testid="receipt-pending"');
    expect(html).toContain("Pending");
    expect(html).not.toMatch(/>v\d/);
    expect(html).toContain(txHash);
  });

  it("a confirmed write: shows its version and no badge", () => {
    const html = render({ txHash, version: 2, kind: "update" });
    expect(html).toContain("Updated");
    expect(html).not.toContain("sent");
    expect(html).not.toContain("receipt-pending");
    expect(html).toContain(">v2<");
  });

  it("shows the fee actually charged, or says it is unavailable (DOQ-67)", () => {
    expect(render({ txHash, version: 2, kind: "update", feeStroops: BigInt(1_060_730) })).toContain(
      "fee charged: 0.106073 XLM",
    );
    expect(render({ txHash, kind: "node", nodeId: "h1" })).toContain("fee charged: unavailable");
    expect(render({ txHash, pending: true, kind: "update" })).toContain("fee: once confirmed");
    expect(render({ txHash, pending: true, kind: "update", feeStroops: BigInt(1_060_730) })).toContain(
      "fee: 0.106073 XLM once confirmed",
    );
    expect(render({ txHash, version: 3, kind: "done", sponsored: true, feeStroops: BigInt(98_765) })).toContain(
      "Sponsored by Doqtri (0.0098765 XLM)",
    );
    expect(render({ txHash, kind: "node", nodeId: "h1", sponsored: true, estimatedFeeStroops: BigInt(98_765) })).toContain(
      "Sponsored by Doqtri (≈ 0.0098765 XLM)",
    );
  });

  it("announces a pending write as information, never as an error", () => {
    toasts.length = 0;
    announceWrite({ txHash, pending: true }, "Saved & registered as v1");
    announceWrite({ txHash, version: 1 }, "Saved & registered as v1");
    expect(toasts).toEqual([
      ["info", PENDING_TOAST],
      ["success", "Saved & registered as v1"],
    ]);
  });
});

describe("ReceiptCard for sign-off writes (DOQ-62)", () => {
  it("labels reviewer changes and a sign-off, with its version and note hash", () => {
    expect(render({ txHash, kind: "reviewer-add", feeStroops: BigInt(10_000) })).toContain("Reviewer added");
    expect(render({ txHash, kind: "reviewer-remove", feeStroops: BigInt(10_000) })).toContain("Reviewer removed");
    const html = render({ txHash, kind: "signoff", version: 3, noteHash: "cd".repeat(32), feeStroops: BigInt(10_000) });
    expect(html).toContain("Signed off");
    expect(html).toContain("v3");
    expect(html).toContain("note sha256 cdcdcd…cdcdcd");
  });
});
