import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MindmapStudio } from "@/components/vault/mindmap-studio";
import { GlobalMindmap } from "@/components/vault/global-mindmap";
import type { Doc } from "@/lib/types";

type StudioProps = Parameters<typeof MindmapStudio>[0];

const seen = vi.hoisted(() => ({ studio: null as unknown, navigate: vi.fn(), open: vi.fn(), pending: "" }));
vi.mock("@/components/vault/mindmap-studio", () => ({
  MindmapStudio: (props: unknown) => {
    seen.studio = props;
    return null;
  },
}));
vi.mock("@/components/vault/navigation", () => ({ useNavigate: () => seen.navigate }));
vi.mock("@/components/vault/note-store", () => ({
  useNoteStore: () => ({
    creation: (id: string) => (id === seen.pending ? { state: "pending" } : undefined),
    open: seen.open,
  }),
}));

describe("clicking a note in the global mindmap", () => {
  beforeEach(() => vi.clearAllMocks());

  function click(id: string) {
    const docs = ["a", "b"].map((id) => ({ id, title: `Note ${id}`, markdown: "## One\n", mindmap: null })) as Doc[];
    renderToStaticMarkup(
      createElement(GlobalMindmap, { docs, savedStyle: null } as unknown as Parameters<typeof GlobalMindmap>[0]),
    );
    const studio = seen.studio as StudioProps;
    const node = studio.graph.nodes.find((node) => node.href?.includes(`/${id}/`))!;
    studio.onNodeClick!(node);
  }

  it("opens that note's mindmap", () => {
    seen.pending = "";
    click("a");
    expect(seen.navigate.mock.calls).toEqual([["/vault/a/mindmap"]]);
    expect(seen.open).not.toHaveBeenCalled();
  });

  it("opens the note itself while the server does not have it yet (DOQ-95)", () => {
    seen.pending = "b";
    click("b");
    expect(seen.open.mock.calls).toEqual([["b"]]);
    expect(seen.navigate).not.toHaveBeenCalled();
  });
});
