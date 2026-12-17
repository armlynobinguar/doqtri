import { describe, expect, it } from "vitest";
import { authorName, openThreadCounts, threadPlace, threadsFromRows, timeAgo } from "@/lib/comments/threads";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 17, 10, minute)).toISOString();
const comment = (id: string, minute: number) => ({ id, author_id: "u", body: id, created_at: at(minute), edited_at: null });
const row = (id: string, over: object = {}) => ({
  id,
  node_id: "h0",
  node_label: "Build",
  detached: false,
  created_by: "u",
  created_at: at(0),
  resolved_at: null,
  note_comments: [comment(`${id}1`, 1)],
  ...over,
});

describe("threadsFromRows", () => {
  it("puts the latest conversation first and each one's comments in order", () => {
    const threads = threadsFromRows([row("a"), row("b", { note_comments: [comment("late", 9), comment("early", 0)] }), row("empty", { note_comments: [] })]);
    expect(threads.map((t) => t.id)).toEqual(["b", "a"]);
    expect(threads[0].comments.map((c) => c.id)).toEqual(["early", "late"]);
  });
});

it("counts open threads on headings the note still has", () => {
  const threads = threadsFromRows([row("a"), row("b"), row("c", { resolved_at: at(2) }), row("d", { detached: true }), row("e", { node_id: "root", node_label: "" })]);
  expect([...openThreadCounts(threads)].sort()).toEqual([["h0", 2], ["root", 1]]);
});

it("names places and people", () => {
  expect(threadPlace({ nodeId: "root", nodeLabel: "" })).toBe("Whole note");
  expect(threadPlace({ nodeId: "h3", nodeLabel: "Ship" })).toBe("Ship");
  const handles = new Map([["u", "ana"]]);
  expect([authorName("u", handles), authorName("gone", handles), authorName(null, handles)]).toEqual(["ana", "Former member", "Former user"]);
});

it("says how long ago, and the date after a week", () => {
  const now = Date.parse(at(0));
  const before = (minutes: number) => timeAgo(new Date(now - minutes * 60_000).toISOString(), now);
  expect([before(0), before(5), before(180), before(3 * 1440)]).toEqual(["just now", "5m ago", "3h ago", "3d ago"]);
  expect(before(30 * 1440)).toContain("2026");
});
