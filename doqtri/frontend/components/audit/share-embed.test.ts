import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShareEmbed } from "@/components/audit/share-embed";

/*
 * Share / Embed (DOQ-72), server-rendered: before the browser's origin is
 * known it uses the one it was given, and it offers all four snippets with
 * a live preview of the badge and the card.
 */

const DOC = "1ddab12a-1b57-49c6-8a32-558ca51deeec";
const ORIGIN = "https://www.doqtri.xyz";

function render(compact = false) {
  return renderToStaticMarkup(createElement(ShareEmbed, { docId: DOC, origin: ORIGIN, compact }));
}

describe("ShareEmbed", () => {
  it("offers the Markdown, HTML card, HTML badge and plain link snippets", () => {
    const html = render();
    for (const key of ["markdown", "iframe", "badge", "link"]) expect(html).toContain(`data-testid="copy-${key}"`);
    expect(html).toContain(`[![Verified on Stellar](${ORIGIN}/api/badge/${DOC})](${ORIGIN}/d/${DOC})`);
    expect(html).toContain("Notion");
  });

  it("previews the badge and the dark card", () => {
    const html = render();
    expect(html).toContain(`<img src="${ORIGIN}/api/badge/${DOC}"`);
    expect(html).toContain(`<iframe src="${ORIGIN}/embed/d/${DOC}"`);
    expect(html).toContain('aria-pressed="true"');
  });

  it("escapes the snippets it shows", () => {
    const html = render();
    expect(html).toContain("&lt;iframe src=&quot;");
    expect(html).not.toContain('<iframe src="https://www.doqtri.xyz/embed/d/1ddab12a-1b57-49c6-8a32-558ca51deeec" width="480"');
  });

  it("shrinks the preview in the ship panel", () => {
    expect(render(true)).toContain("height:210px");
    expect(render(false)).toContain("height:220px");
  });
});
