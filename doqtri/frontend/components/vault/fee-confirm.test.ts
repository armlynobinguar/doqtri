import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FeeSummary } from "@/components/vault/fee-confirm";

/*
 * The fee step's words before a signature (DOQ-67). Rendered to static
 * markup, since the unit tests run in Node without a DOM.
 */

const render = (preview: import("@/lib/stellar/fee-preview").FeePreview) =>
  renderToStaticMarkup(createElement(FeeSummary, { preview }));

describe("FeeSummary", () => {
  it("a user-paid write: the estimate, the most authorised, and that it is only an estimate", () => {
    const html = render({
      resourceFeeStroops: BigInt(1_059_730),
      inclusionFeeStroops: BigInt(100),
      estimatedTotal: BigInt(1_059_830),
      maxAuthorized: BigInt(1_059_830),
      sponsored: false,
    });
    expect(html).toContain("Estimated fee ≈ 0.105983 XLM");
    expect(html).toContain("up to 0.105983 XLM authorised");
    expect(html).toContain("the network may charge less; this is an estimate");
    expect(html).toContain("isn&#x27;t a cap");
    expect(html).not.toContain("Sponsored");
  });

  it("a sponsored write: Doqtri pays, with the amount, and no authorised maximum", () => {
    const html = render({
      resourceFeeStroops: BigInt(98_665),
      inclusionFeeStroops: BigInt(100),
      estimatedTotal: BigInt(98_765),
      maxAuthorized: BigInt(0),
      sponsored: true,
    });
    expect(html).toContain("Sponsored by Doqtri (≈ 0.0098765 XLM)");
    expect(html).not.toContain("authorised");
  });
});
