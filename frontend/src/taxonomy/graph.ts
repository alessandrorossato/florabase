import type { Node } from "./api";
import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
const t = getT(taxonomyCatalog);

export const NODE_WIDTH = 216;
export const NODE_HEIGHT = 64;
const READABLE_ZOOM = 0.9;
export const GRAPH_LIMIT = 240;
export interface GraphIndex {
  nodes: Map<string, Node>;
  children: Map<string | null, string[]>;
  roots: string[];
}
const speciesRanks = ["species", "subspecies", "variety", "form"];
const mainRanks = new Set([
  "kingdom",
  "phylum",
  "class",
  "order",
  "family",
  "genus",
  ...speciesRanks,
]);
/** Ranks that name one kind of plant, so a photo of one identity can stand for them. */
export function isSpeciesRank(rank: string): boolean {
  return speciesRanks.includes(rank);
}
export function isItalicRank(rank: string): boolean {
  return rank === "genus" || isSpeciesRank(rank);
}

/**
 * The taxa both views show: main ranks, and any other rank where the collection branches or that
 * the user chose. A hidden rank's children hang from its nearest shown ancestor.
 */
export function displayNodes(
  nodes: Node[],
  allRanks: boolean,
  keep: (string | undefined)[] = [],
): Node[] {
  if (allRanks) return nodes;
  const byId = new Map(nodes.map((node) => [node.taxon.source_taxon_id, node]));
  const childCount = new Map<string, number>();
  for (const node of nodes)
    if (node.parent_id)
      childCount.set(node.parent_id, (childCount.get(node.parent_id) ?? 0) + 1);
  const shown = new Set(
    nodes
      .filter(
        ({ taxon }) =>
          mainRanks.has(taxon.rank) ||
          (childCount.get(taxon.source_taxon_id) ?? 0) > 1 ||
          keep.includes(taxon.source_taxon_id),
      )
      .map((node) => node.taxon.source_taxon_id),
  );
  return nodes
    .filter((node) => shown.has(node.taxon.source_taxon_id))
    .map((node) => {
      let parent = node.parent_id;
      // Broken source data can loop; stop instead of following it forever.
      const seen = new Set<string>([node.taxon.source_taxon_id]);
      while (parent) {
        if (seen.has(parent)) {
          parent = null;
          break;
        }
        if (shown.has(parent)) break;
        seen.add(parent);
        parent = byId.get(parent)?.parent_id ?? null;
      }
      return parent === node.parent_id ? node : { ...node, parent_id: parent };
    });
}
export function graphIndex(nodes: Node[]): GraphIndex {
  const byId = new Map(nodes.map((node) => [node.taxon.source_taxon_id, node]));
  const children = new Map<string | null, string[]>();
  for (const node of nodes) {
    const parent =
      node.parent_id && byId.has(node.parent_id) ? node.parent_id : null;
    const siblings = children.get(parent) ?? [];
    siblings.push(node.taxon.source_taxon_id);
    children.set(parent, siblings);
  }
  for (const ids of children.values())
    ids.sort(
      (a, b) =>
        (byId.get(a)?.taxon.scientific_name ?? "").localeCompare(
          byId.get(b)?.taxon.scientific_name ?? "",
        ) || a.localeCompare(b),
    );
  return { nodes: byId, children, roots: children.get(null) ?? [] };
}
export function ancestry(index: GraphIndex, id: string): string[] {
  const result: string[] = [],
    seen = new Set<string>();
  let current: string | null = id;
  while (current && index.nodes.has(current) && !seen.has(current)) {
    seen.add(current);
    result.unshift(current);
    current = index.nodes.get(current)?.parent_id ?? null;
  }
  return result;
}
export function initialExpansion(index: GraphIndex): Set<string> {
  const open = new Set<string>();
  const queue = index.roots.map((id) => ({ id, depth: 0 }));
  for (const item of queue) {
    if (item.depth >= 3) continue;
    open.add(item.id);
    for (const id of index.children.get(item.id) ?? [])
      queue.push({ id, depth: item.depth + 1 });
  }
  return open;
}
/** Everything reachable from the roots through open branches. */
export function reachable(index: GraphIndex, expanded: Set<string>): string[] {
  const result = [...index.roots];
  for (const id of result)
    if (expanded.has(id)) result.push(...(index.children.get(id) ?? []));
  return result;
}
/** A focused branch: its ancestors, itself and everything below. Empty when it is not shown. */
export function branchIds(index: GraphIndex, branch = ""): Set<string> {
  const result = new Set(ancestry(index, branch));
  if (!result.size) return result;
  const pending = [branch];
  for (const id of pending) {
    result.add(id);
    pending.push(...(index.children.get(id) ?? []));
  }
  return result;
}
export interface PlacedNode {
  node: Node;
  id: string;
  parent: string | null;
  x: number;
  y: number;
  depth: number;
}
export interface GraphLayout {
  nodes: PlacedNode[];
  width: number;
  height: number;
  limited: boolean;
}

/** Edges follow the index. Rank limits stop at an actual source rank, never invent a missing one. */
export function layoutGraph(
  index: GraphIndex,
  expanded: Set<string>,
  branch = "",
  through = "",
  limit = GRAPH_LIMIT,
): GraphLayout {
  const allowed = branchIds(index, branch);
  const stack = [...index.roots]
    .reverse()
    .map((id) => ({ id, parent: null as string | null, depth: 0 }));
  const rows: PlacedNode[] = [],
    seen = new Set<string>();
  let limited = false;
  while (stack.length) {
    const item = stack.pop();
    if (!item || seen.has(item.id) || (allowed.size && !allowed.has(item.id)))
      continue;
    seen.add(item.id);
    const node = index.nodes.get(item.id);
    if (!node) continue;
    if (rows.length >= limit) {
      limited = true;
      break;
    }
    rows.push({ ...item, node, x: 28 + item.depth * (NODE_WIDTH + 48), y: 0 });
    if (expanded.has(item.id) && node.taxon.rank !== through) {
      for (const id of [...(index.children.get(item.id) ?? [])].reverse())
        stack.push({ id, parent: item.id, depth: item.depth + 1 });
    }
  }
  const positions = new Map(rows.map((row) => [row.id, row]));
  const childPositions = new Map<string, PlacedNode[]>();
  for (const row of rows)
    if (row.parent)
      childPositions.set(row.parent, [
        ...(childPositions.get(row.parent) ?? []),
        row,
      ]);
  let leaf = 0;
  for (const row of [...rows].reverse()) {
    const kids = childPositions.get(row.id) ?? [];
    row.y = kids.length
      ? (kids[0].y + kids[kids.length - 1].y) / 2
      : 24 + leaf++ * (NODE_HEIGHT + 20);
  }
  // Reverse postorder gives sibling subtrees stable, non-overlapping vertical bands.
  const maxY = Math.max(0, ...rows.map((row) => row.y));
  for (const row of positions.values()) row.y = maxY - row.y + 24;
  return {
    nodes: rows,
    width: Math.max(380, ...rows.map((row) => row.x + NODE_WIDTH + 28)),
    height: Math.max(240, maxY + NODE_HEIGHT + 48),
    limited,
  };
}
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}
export function fitCamera(
  layout: Pick<GraphLayout, "width" | "height">,
  size: { width: number; height: number },
): Camera {
  const zoom = Math.max(
    0.03,
    Math.min(1, size.width / layout.width, size.height / layout.height) * 0.94,
  );
  return {
    zoom,
    x: (size.width - layout.width * zoom) / 2,
    y: (size.height - layout.height * zoom) / 2,
  };
}
/**
 * The first view keeps names readable: everything when it fits, otherwise the start of the tree,
 * moved only as far as needed to show the target and the taxa just below it.
 */
export function startCamera(
  layout: GraphLayout,
  size: { width: number; height: number },
  targetId: string,
): Camera {
  const fit = fitCamera(layout, size);
  const target = layout.nodes.find((node) => node.id === targetId);
  if (fit.zoom >= READABLE_ZOOM || !target) return fit;
  const zoom = READABLE_ZOOM,
    margin = 16;
  const below = layout.nodes.find((node) => node.parent === targetId);
  const right = ((below ?? target).x + NODE_WIDTH) * zoom + margin * 2;
  const start = margin - Math.min(...layout.nodes.map((node) => node.x)) * zoom;
  return {
    zoom,
    x: Math.max(margin - target.x * zoom, Math.min(start, size.width - right)),
    y:
      layout.height * zoom <= size.height
        ? (size.height - layout.height * zoom) / 2
        : size.height / 2 - (target.y + NODE_HEIGHT / 2) * zoom,
  };
}
export function zoomCamera(
  camera: Camera,
  factor: number,
  point: { x: number; y: number },
): Camera {
  const zoom = Math.max(0.03, Math.min(2.5, camera.zoom * factor)),
    ratio = zoom / camera.zoom;
  return {
    zoom,
    x: point.x - (point.x - camera.x) * ratio,
    y: point.y - (point.y - camera.y) * ratio,
  };
}
export function edgePath(parent: PlacedNode, child: PlacedNode): string {
  const x = parent.x + NODE_WIDTH,
    y = parent.y + NODE_HEIGHT / 2,
    endY = child.y + NODE_HEIGHT / 2,
    middle = (x + child.x) / 2;
  return t("graph.mC", {
    x: String(x),
    y: String(y),
    middle: String(middle),
    y2: String(y),
    middle2: String(middle),
    endY: String(endY),
    x2: String(child.x),
    endY2: String(endY),
  });
}
