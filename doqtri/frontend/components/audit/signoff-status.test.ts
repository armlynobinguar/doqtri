import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SignoffStatus } from "@/components/audit/signoff-status";
import { signoffProgress } from "@/lib/signoff/progress";

/* The sign-off tag's states (DOQ-75), rendered to static markup. */

const A = "GA".padEnd(56, "A");
const B = "GB".padEnd(56, "B");
const render = (progress: ReturnType<typeof signoffProgress> | null) => renderToStaticMarkup(createElement(SignoffStatus, { progress }));

describe("SignoffStatus", () => {
  it("shows waiting for sign-off with the count", () => {
    const html = render(signoffProgress(3, [{ reviewer: A }, { reviewer: B }], [{ reviewer: A, version: 3 }]));
    expect(html).toContain("v3 waiting for sign-off (1/2)");
    expect(html).toContain('data-testid="signoff-status"');
  });

  it("shows signed off once every reviewer signed", () => {
    expect(render(signoffProgress(2, [{ reviewer: A }], [{ reviewer: A, version: 2 }]))).toContain("v2 signed off (1/1)");
  });

  it("shows nothing without reviewers or without a reading", () => {
    expect(render(signoffProgress(2, [], []))).toBe("");
    expect(render(null)).toBe("");
  });
});
