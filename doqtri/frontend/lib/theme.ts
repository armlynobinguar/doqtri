import type { KindColors } from "@/lib/mindmap-style";
import type { MapNodeKind } from "@/lib/mindmap-graph";

/**
 * Canvas colours. The graph and the mindmap paint into a <canvas>, which
 * cannot use CSS custom properties, so they read the `--graph-*` and
 * `--mindmap-*` variables in app/globals.css at draw time and again when the
 * theme changes (useColorMode). Those variables carry the light variants.
 */

/** A colour variable off <html>, as written there (plain hex); empty on the server. */
function cssVar(name: string): string {
  if (typeof document === "undefined") return "";
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function readGraphColors() {
  return {
    /** Resolved note nodes. */
    node: cssVar("--graph-node"),
    /** Unresolved [[link]] targets: stroke only, no fill. */
    ghostStroke: cssVar("--ghost"),
    /** The halo ring on the active note. */
    activeRing: cssVar("--graph-active-ring"),
    link: cssVar("--graph-link"),
    label: cssVar("--graph-label"),
    labelActive: cssVar("--graph-label-active"),
    background: cssVar("--graph-background"),
  };
}

/**
 * The Monochrome mindmap preset in dark mode. It is stored with each map and
 * pasted between maps as a style code, so it needs concrete colours; they
 * equal the dark `--mindmap-*` variables in app/globals.css, which
 * readMindmapColors swaps in on screen.
 *
 * The ramp runs from white at the root to dim graphite at the leaves, which is what
 * carries the hierarchy once the radial layout has spread the tree out. Muted
 * lavender marks the two nodes that are not part of a single document's tree — the
 * document nodes and the shared-concept hubs in the global view — because
 * purple is the app's derived / on-chain affordance color.
 */
export const MINDMAP_COLORS = {
  root: { fill: "#24252c", stroke: "#f4f5f7", text: "#f4f5f7" },
  theme: { fill: "#1a1b20", stroke: "#8a8d97", text: "#dfe1e6" },
  concept: { fill: "#141519", stroke: "#3a3d45", text: "#b0b4bd" },
  detail: { fill: "#0f1013", stroke: "#26282e", text: "#7d828d" },
  document: { fill: "#1d1c2a", stroke: "#a9a3dc", text: "#e6e4f6" },
  hub: { fill: "#18172a", stroke: "#827cb8", text: "#d3d0ee" },
  link: "#34373f",
  background: "#08090b",
  backgroundAlt: "#16171c",
} as const;

const KINDS: MapNodeKind[] = ["root", "theme", "concept", "detail", "document", "hub"];

/** The Monochrome palette for the current theme, from the `--mindmap-*` variables. */
export function readMindmapColors() {
  const kind = (k: MapNodeKind): KindColors => ({
    fill: cssVar(`--mindmap-${k}-fill`),
    stroke: cssVar(`--mindmap-${k}-stroke`),
    text: cssVar(`--mindmap-${k}-text`),
  });
  const kinds = Object.fromEntries(KINDS.map((k) => [k, kind(k)])) as Record<MapNodeKind, KindColors>;
  return {
    background: cssVar("--mindmap-background"),
    backgroundAlt: cssVar("--mindmap-background-alt"),
    link: cssVar("--mindmap-link"),
    kinds,
    depthFrom: kinds.root.stroke,
    depthTo: kinds.concept.stroke,
  };
}
