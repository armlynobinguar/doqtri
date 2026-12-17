import { describe, expect, it } from "vitest";
import { bodyParts, decodeMentions, encodeMentions, handlesOf, mentionAt, suggestPeople } from "@/lib/comments/mentions";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const ANA = { userId: id(1), label: "ana@example.com" };
const ANA_B = { userId: id(2), label: "ana.b@example.com" };
const WALLET = { userId: id(3), label: "GAVCMAE3ZHNFI4U3QJA2A6DD2VYVF7PHGCNNNUV4CW7JV5XMHFJZHQYE" };
const people = [ANA, ANA_B, WALLET];
const handles = handlesOf(people);

describe("handles", () => {
  it("are an email's name or a shortened wallet, and whole labels when two would clash", () => {
    expect(handles.get(ANA.userId)).toBe("ana");
    expect(handles.get(WALLET.userId)!.length).toBeLessThan(16);
    const clash = handlesOf([ANA, { userId: id(4), label: "Ana@other.org" }, { userId: id(5), label: null }]);
    expect([...clash.values()]).toEqual(["ana@example.com", "Ana@other.org"]);
  });
});

describe("encodeMentions", () => {
  it.each([
    ["@ana can you look?", `@{${id(1)}} can you look?`],
    ["ping @Ana, @ana.b.", `ping @{${id(1)}}, @{${id(2)}}.`],
    ["(@ana's plan)", `(@{${id(1)}}'s plan)`],
    [`cc @${handles.get(WALLET.userId)}`, `cc @{${id(3)}}`],
    // Not members, or not mentions at all.
    ["@anabel and @ana.c", "@anabel and @ana.c"],
    ["mail me@ana or ana@example.com", "mail me@ana or ana@example.com"],
  ])("%s", (typed, stored) => expect(encodeMentions(typed, handles)).toBe(stored));

  it("comes back as it was typed, and keeps someone who has left", () => {
    const stored = encodeMentions("@ana.b see @ana", handles);
    expect(decodeMentions(stored, handles)).toBe("@ana.b see @ana");
    const withoutAna = handlesOf([ANA_B]);
    expect(encodeMentions(decodeMentions(stored, withoutAna), withoutAna)).toBe(stored);
  });

  it("works where two people share a name", () => {
    const clash = handlesOf([ANA, { userId: id(4), label: "ana@other.org" }]);
    expect(encodeMentions("@ana@other.org hi", clash)).toBe(`@{${id(4)}} hi`);
  });
});

it("splits a comment into text and people, naming nobody who left", () => {
  expect(bodyParts(`Hi @{${id(1)}} and @{${id(9)}}!`, handles)).toEqual([
    { text: "Hi " },
    { userId: id(1), name: "ana" },
    { text: " and " },
    { userId: id(9), name: "former member" },
    { text: "!" },
  ]);
});

it("finds the handle being typed at the caret", () => {
  expect(mentionAt("hey @an", 7)).toEqual({ start: 4, query: "an" });
  expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
  expect(mentionAt("hey @ana you", 12)).toBeNull();
  expect(mentionAt("me@exam", 7)).toBeNull();
  expect(mentionAt("plain", 5)).toBeNull();
});

it("offers names that start with what was typed first", () => {
  const bo = { userId: id(6), label: "bo@ana.org" };
  const all = [bo, ...people];
  expect(suggestPeople(all, handlesOf(all), "an").map((p) => p.userId)).toEqual([id(1), id(2), id(6)]);
  expect(suggestPeople(all, handlesOf(all), "zz")).toEqual([]);
});
