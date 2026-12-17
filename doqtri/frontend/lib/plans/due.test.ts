import { describe, expect, it } from "vitest";
import { byUrgency, dayOf, dueLabel, dueState, groupByDue, ownedBy, type PlannedNode } from "@/lib/plans/due";

const TODAY = "2026-12-17";
const plan = (nodeLabel: string, dueOn: string | null, status: PlannedNode["status"] = null) => ({ nodeLabel, dueOn, status }) as PlannedNode;

describe("dueState", () => {
  it.each([
    ["2026-12-16", null, "late"],
    ["2026-12-17", null, "soon"],
    ["2026-12-24", null, "soon"],
    ["2026-12-25", null, "later"],
    [null, null, "undated"],
    ["2026-12-01", "Building", "late"],
    ["2026-12-01", "Built", "done"],
    ["2026-12-01", "Verified", "done"],
  ] as const)("due %s, %s: %s", (dueOn, status, state) => expect(dueState({ dueOn, status }, TODAY)).toBe(state));
});

it("says how late, or when", () => {
  expect(["2026-12-14", "2026-12-16", "2026-12-17", "2026-12-18"].map((d) => dueLabel(d, TODAY))).toEqual(["3 days late", "1 day late", "today", "tomorrow"]);
  expect(dueLabel("2026-12-20", TODAY)).not.toContain("2026");
  expect(dueLabel("2027-01-05", TODAY)).toContain("2027");
});

it("takes today from the reader's own clock", () => {
  expect(dayOf(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
});

it("narrows to the reader's own, or to what nobody has taken", () => {
  const plans = [{ ...plan("mine", null), ownerId: "me" }, { ...plan("theirs", null), ownerId: "bo" }, { ...plan("free", null), ownerId: null }];
  const names = (filter: Parameters<typeof ownedBy>[1], me: string | null = "me") => ownedBy(plans, filter, me).map((p) => p.nodeLabel);
  expect([names("all"), names("mine"), names("nobody")]).toEqual([["mine", "theirs", "free"], ["mine"], ["free"]]);
  expect(names("mine", null)).toEqual([]);
});

it("puts the most pressing first and what is done last", () => {
  const plans = [plan("done", "2026-12-01", "Built"), plan("later", "2027-02-01"), plan("no date", null), plan("late", "2026-12-10"), plan("later still late", "2026-12-12"), plan("soon", "2026-12-18")];
  expect(byUrgency(plans, TODAY).map((p) => p.nodeLabel)).toEqual(["late", "later still late", "soon", "later", "no date", "done"]);
  expect(groupByDue(plans, TODAY).map((g) => [g.state, g.plans.length])).toEqual([["late", 2], ["soon", 1], ["later", 1], ["undated", 1], ["done", 1]]);
});
