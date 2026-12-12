import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Field, fieldControlProps } from "@/components/ui/field";

// Children go in createElement's third argument, which the props type cannot see.
type FieldProps = Parameters<typeof Field>[0];

/*
 * How Field ties its label, help and error to the control (DOQ-77). Static
 * markup: the unit tests run in Node without a DOM.
 */

const attr = (html: string, tag: string, name: string) =>
  new RegExp(`<${tag}[^>]*\\s${name}="([^"]*)"`).exec(html)?.[1];

describe("fieldControlProps", () => {
  it("gives the control an id and nothing else when there is no help or error", () => {
    expect(fieldControlProps("f", {}, { description: false, error: false })).toEqual({
      id: "f-control",
      "aria-describedby": undefined,
      "aria-invalid": undefined,
    });
  });

  it("keeps the control's own id and describedby, then adds the description and error", () => {
    expect(
      fieldControlProps("f", { id: "email", "aria-describedby": "hint" }, { description: true, error: true }),
    ).toEqual({ id: "email", "aria-describedby": "hint f-description f-error", "aria-invalid": true });
  });

  it("leaves aria-invalid to the control when no error shows", () => {
    expect(fieldControlProps("f", { "aria-invalid": true }, { description: true, error: false })).toMatchObject({
      "aria-describedby": "f-description",
      "aria-invalid": true,
    });
  });
});

describe("Field", () => {
  it("labels the control and points it at its description and error", () => {
    const html = renderToStaticMarkup(
      createElement(
        Field,
        { label: "Email", description: "Where receipts go.", error: "Enter an email address." } as FieldProps,
        createElement("input", { type: "email" }),
      ),
    );
    const id = attr(html, "input", "id");
    expect(id).toBeTruthy();
    expect(attr(html, "label", "for")).toBe(id);
    expect(attr(html, "input", "aria-invalid")).toBe("true");
    const [descId, errId] = attr(html, "input", "aria-describedby")!.split(" ");
    expect(html).toContain(`id="${descId}"`);
    expect(html).toMatch(new RegExp(`id="${errId}"[^>]*>Enter an email address.<`));
  });

  it("is neither described nor invalid with only a label", () => {
    const html = renderToStaticMarkup(createElement(Field, { label: "Name" } as FieldProps, createElement("input")));
    expect(attr(html, "input", "aria-describedby")).toBeUndefined();
    expect(attr(html, "input", "aria-invalid")).toBeUndefined();
  });
});
