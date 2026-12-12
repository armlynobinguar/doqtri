import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button, IconButton, type IconButtonProps } from "@/components/ui/button";

/*
 * Button's loading state and IconButton's required name (DOQ-77). Static
 * markup: the unit tests run in Node without a DOM.
 */

describe("IconButton", () => {
  it("renders its aria-label as the button's name, ghost and icon-sized by default", () => {
    const html = renderToStaticMarkup(createElement(IconButton, { "aria-label": "Close" }, "x"));
    expect(html).toMatch(/^<button[^>]*aria-label="Close"/);
    expect(html).toContain("size-8");
    expect(html).toContain("pointer-coarse:min-h-10");
    expect(html).toContain("pointer-coarse:min-w-10");
  });

  it("will not type-check without an aria-label", () => {
    // @ts-expect-error aria-label is required
    const props: IconButtonProps = { children: "x" };
    expect(props).toBeDefined();
  });
});

describe("Button", () => {
  it("is busy and disabled, with a spinner, while loading", () => {
    const html = renderToStaticMarkup(createElement(Button, { loading: true }, "Save"));
    expect(html).toMatch(/aria-busy="true"/);
    // Focusable while busy: aria-disabled, not the native attribute that drops focus.
    expect(html).toMatch(/aria-disabled="true"/);
    expect(html).not.toMatch(/\sdisabled=""/);
    expect(html).toContain('data-spinner=""');
    expect(html).toContain("animate-spin");
  });

  it("has no spinner or busy state otherwise, and no transition-all or outer glow", () => {
    const html = renderToStaticMarkup(createElement(Button, null, "Save"));
    expect(html).not.toContain("aria-busy");
    expect(html).not.toContain('data-spinner=""');
    expect(html).not.toContain("transition-all");
    expect(html).not.toMatch(/0_6px_20px|0_8px_28px/);
  });
});
