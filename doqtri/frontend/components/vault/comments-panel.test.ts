import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { NoteComments } from "@/hooks/use-comments";
import { handlesOf } from "@/lib/comments/mentions";
import { threadsFromRows } from "@/lib/comments/threads";

/* The comments section (WP-1.7), rendered to static markup. */

vi.mock("@/lib/comments/client", () => ({}));
import { CommentsPanel } from "@/components/vault/comments-panel";

const ANA = "00000000-0000-4000-8000-000000000001";
const BO = "00000000-0000-4000-8000-000000000002";
const people = [{ userId: ANA, label: "ana@example.com" }, { userId: BO, label: "bo@example.com" }];

const row = (id: string, over: object = {}) => ({
  id, node_id: "h1", node_label: "Ship", detached: false, created_by: ANA, created_at: "2026-12-17T10:00:00Z", resolved_at: null,
  note_comments: [{ id: `${id}1`, author_id: ANA, body: `Ready, @{${BO}}? <b>${id}</b>`, created_at: "2026-12-17T10:00:00Z", edited_at: null }],
  ...over,
});

const render = (over: Partial<NoteComments> = {}, place = "root") =>
  renderToStaticMarkup(
    createElement(CommentsPanel, {
      title: "Plan",
      markdown: "# Build\n\n# Ship",
      place,
      onPlace: () => {},
      notes: { docId: "d", threads: [], people, handles: handlesOf(people), me: BO, role: "viewer", unread: new Set<string>(), state: "ready", reload: async () => {}, ...over },
    }),
  );

describe("CommentsPanel", () => {
  it("shows what was said, by whom and where, as text", () => {
    const html = render({ threads: threadsFromRows([row("t")]) });
    expect(html).toContain("Ship");
    expect(html).toContain(">ana</span>");
    expect(html).toContain("@bo");
    expect(html).toContain("&lt;b&gt;t&lt;/b&gt;");
    expect(html).not.toContain(BO);
  });

  it("offers each person only what they may do", () => {
    const threads = threadsFromRows([row("t")]);
    const viewer = render({ threads });
    expect(viewer).not.toContain("Resolve thread");
    expect(viewer).not.toContain("Delete comment");
    expect(viewer).toContain("Reply");
    const author = render({ threads, me: ANA });
    expect(author).toContain("Resolve thread");
    expect(author).toContain("Edit comment");
    const admin = render({ threads, role: "admin" });
    expect(admin).toContain("Delete comment");
    expect(admin).not.toContain("Edit comment");
  });

  it("narrows to the picked heading, and keeps resolved threads behind their own filter", () => {
    const threads = threadsFromRows([row("ship"), row("build", { node_id: "h0", node_label: "Build" }), row("done", { resolved_at: "2026-12-17T11:00:00Z" })]);
    expect(render({ threads }).match(/data-testid="comment-thread"/g)).toHaveLength(2);
    const ship = render({ threads }, "h1");
    expect(ship.match(/data-testid="comment-thread"/g)).toHaveLength(1);
    expect(ship).toContain("Resolved 1");
  });

  it("marks a thread whose heading is gone", () => {
    expect(render({ threads: threadsFromRows([row("t", { detached: true })]) })).toContain("heading gone");
  });

  it("says when comments could not be read", () => {
    expect(render({ state: "failed" })).toContain("Try again");
  });
});
