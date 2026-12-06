import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewsView } from "@/components/vault/reviews-view";
import type { InboxItem } from "@/lib/signoff/inbox";
import { signoffProgress } from "@/lib/signoff/progress";

/* The reviewer's inbox (DOQ-75), rendered to static markup. */

const ME = "GAVCMAE3ZHNFI4U3QJA2A6DD2VYVF7PHGCNNNUV4CW7JV5XMHFJZHQYE";
const OTHER = "GDXKMMUK6GGCTPCZJDKQJZFS6RQVQNKL4C7VR2WAGUNOORYYHGQ74V6N";
const DOC = "6ab2f80f-6d44-4456-89e9-8ca08aecf6ec";

const render = (items: InboxItem[] | null) => renderToStaticMarkup(createElement(ReviewsView, { items }));

describe("ReviewsView", () => {
  it("links a note waiting for the reviewer straight to its sign-off section", () => {
    const html = render([
      {
        inviteId: "i",
        docId: DOC,
        reviewerAddress: ME,
        invitedAt: "2026-12-06",
        state: "to-sign",
        version: 3,
        progress: signoffProgress(3, [{ reviewer: ME }, { reviewer: OTHER }], [{ reviewer: OTHER, version: 3 }]),
      },
    ]);
    expect(html).toContain("Waiting for your sign-off on v3");
    expect(html).toContain(`href="/d/${DOC}#review-signoff"`);
    expect(html).toContain("Open and sign off");
    expect(html).toContain("v3 waiting for sign-off (1/2)");
  });

  it("shows an invite the owner hasn't named on-chain yet", () => {
    const html = render([{ inviteId: "i", docId: DOC, reviewerAddress: ME, invitedAt: "t", state: "not-named", version: 3, progress: null }]);
    expect(html).toContain("the owner still has to name you on-chain");
    expect(html).toContain("Open audit page");
  });

  it("has an empty state and an unavailable state", () => {
    expect(render([])).toContain('data-testid="reviews-empty"');
    expect(render(null)).toContain('data-testid="reviews-unavailable"');
  });
});
