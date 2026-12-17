import { describe, expect, it } from "vitest";
import { anchorChanges, type NodeAnchorRow } from "@/lib/node-anchors";
import { headingsOf } from "@/lib/node-remap";

const heads = (...labels: string[]) => headingsOf("Plan", labels.map((l) => `# ${l}`).join("\n\n"));
const row = (id: string, node_id: string, node_label: string, detached = false): NodeAnchorRow => ({ id, node_id, node_label, detached });

describe("anchorChanges", () => {
  it("leaves rows alone while their heading stays put, the note's own included", () => {
    expect(anchorChanges([row("a", "h0", "Build"), row("n", "root", "")], heads("Build", "Ship"), heads("Build"))).toEqual([]);
  });

  it("moves everything on a heading together when one is inserted above", () => {
    const changes = anchorChanges([row("a", "h0", "Build"), row("b", "h0", "Build"), row("c", "h1", "Ship")], heads("Plan it", "Build", "Ship"), heads("Build", "Ship"));
    expect(changes).toEqual([
      { id: "a", node_id: "h1", detached: false },
      { id: "b", node_id: "h1", detached: false },
      { id: "c", node_id: "h2", detached: false },
    ]);
  });

  it("follows a rename, even with a heading inserted above it", () => {
    expect(anchorChanges([row("a", "h1", "Ship")], heads("Build", "Launch"), heads("Build", "Ship"))).toEqual([
      { id: "a", node_id: "h1", node_label: "Launch", detached: false },
    ]);
  });

  it("detaches rows whose heading was deleted, and reattaches them when it comes back", () => {
    expect(anchorChanges([row("a", "h1", "Ship")], heads("Build"), heads("Build", "Ship"))).toEqual([{ id: "a", node_id: "h1", detached: true }]);
    expect(anchorChanges([row("a", "h1", "Ship", true)], heads("Ship", "Build"), heads("Build"))).toEqual([{ id: "a", node_id: "h0", detached: false }]);
  });

  it("never hands a deleted heading's rows to the heading that took its place", () => {
    const changes = anchorChanges([row("gone", "h0", "Build"), row("kept", "h1", "Ship")], heads("Ship"), heads("Build", "Ship"));
    const byId = Object.fromEntries(changes.map((c) => [c.id, c]));
    expect(byId.kept).toEqual({ id: "kept", node_id: "h0", detached: false });
    expect(byId.gone.detached).toBe(true);
    expect(byId.gone.node_id).not.toBe("h0");
  });
});
