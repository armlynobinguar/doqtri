import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FeeSummary, overCap } from "@/components/vault/fee-confirm";
import type { FeePreview } from "@/lib/stellar/fee-preview";

/*
 * The fee step's words before a signature (DOQ-67). Rendered to static
 * markup, since the unit tests run in Node without a DOM.
 */

const render = (preview: FeePreview) => renderToStaticMarkup(createElement(FeeSummary, { preview }));
const freighter: FeePreview = {
  resourceFeeStroops: BigInt(1_059_730),
  inclusionFeeStroops: BigInt(100),
  estimatedTotal: BigInt(1_059_830),
  maxAuthorized: BigInt(1_059_830),
  sponsored: false,
  relay: false,
};

describe("FeeSummary", () => {
  it("a Freighter write: the estimate, the most authorised, and that it is only an estimate", () => {
    const html = render(freighter);
    expect(html).toContain("Estimated fee ≈ 0.105983 XLM");
    expect(html).toContain("up to 0.105983 XLM authorised");
    expect(html).toContain("the network may charge less; this is an estimate");
    expect(html).toContain("not a cap");
    expect(html).not.toContain("fee-over-cap");
  });

  it("a user-paid passkey write: about what is charged, and the cap as Doqtri's safety cap", () => {
    const html = render({
      ...freighter,
      inclusionFeeStroops: BigInt(1_000),
      estimatedTotal: BigInt(1_060_730),
      maxAuthorized: BigInt(5_000_000_000),
      relay: true,
    });
    expect(html).toContain("You&#x27;ll be charged about 0.106073 XLM.");
    expect(html).toContain("Doqtri&#x27;s safety cap for this write is 500 XLM; the relay refuses anything above it.");
    expect(html).not.toContain("authorised");
  });

  it("an estimate above the cap: says it would be refused (and Continue is blocked)", () => {
    const preview = { ...freighter, relay: true, estimatedTotal: BigInt(6_000_000_000), maxAuthorized: BigInt(5_000_000_000) };
    expect(overCap(preview)).toBe(true);
    expect(overCap(freighter)).toBe(false);
    expect(render(preview)).toContain('data-testid="fee-over-cap"');
  });

  it("a sponsored write: Doqtri pays, with the amount, and no authorised maximum", () => {
    const html = render({ ...freighter, estimatedTotal: BigInt(98_765), maxAuthorized: BigInt(0), sponsored: true });
    expect(html).toContain("Sponsored by Doqtri (≈ 0.0098765 XLM)");
    expect(html).not.toContain("authorised");
  });
});
