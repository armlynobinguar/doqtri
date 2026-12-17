import { expect, it } from "vitest";
import { headingsOfMap } from "@/lib/map-headings";
import { mindmapFromHeadings, toDocMindmap } from "@/lib/mindmap-types";
import { headingsOf } from "@/lib/node-remap";

const ids = (map: ReturnType<typeof headingsOfMap>) => [...map].map(([node, heading]) => [node, heading.id]);

it("is the heading itself in a map made from headings, a folded title line included", () => {
  const markdown = "# Plan\n\n## Build\n\n## Ship";
  expect(ids(headingsOfMap(mindmapFromHeadings("Plan", markdown), headingsOf("Plan", markdown), true))).toEqual([["h1", "h1"], ["h2", "h2"]]);
});

it("is the one heading a concept is worded like, and none when there isn't one or there are two", () => {
  const headings = headingsOf("Plan", "# Ship  it\n\n# Risks\n\n# Risks");
  const map = toDocMindmap("Plan", { label: "Plan", children: [{ label: "ship it" }, { label: "Risks" }, { label: "Morale" }] });
  expect(ids(headingsOfMap(map, headings, false))).toEqual([["c0", "h0"]]);
});
