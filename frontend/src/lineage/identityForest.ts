import type { components } from "../api/schema";

export type IdentityLineageGraph =
  components["schemas"]["IdentityLineageGraph"];
export type GraphNode = IdentityLineageGraph["nodes"][number];

const keyOf = (kind: string, id: string) => `${kind}:${id}`;
export const nodeKey = (node: GraphNode) =>
  keyOf(node.record.kind, node.record.id);

export interface RecordedParent {
  node: GraphNode;
  /** "seed" and "pollen" for a seed lot's parents; both when the plant was selfed. */
  roles: string[];
}

export interface LineageForest {
  /** Records that start a recorded chain, in response order (identity records first). */
  roots: GraphNode[];
  /** Identity records with no recorded relationship at all. */
  independent: GraphNode[];
  children: Map<string, GraphNode[]>;
  /** Recorded parents per record; two for a cross made with a collection plant. */
  parents: Map<string, RecordedParent[]>;
}

/**
 * Arranges the graph as a forest using only its explicit edges. Records that share the
 * identity but have no edge stay apart: shared identity is never lineage.
 */
export function buildForest(graph: IdentityLineageGraph): LineageForest {
  const byKey = new Map(graph.nodes.map((node) => [nodeKey(node), node]));
  const children = new Map<string, GraphNode[]>();
  const parents = new Map<string, RecordedParent[]>();
  for (const edge of graph.edges) {
    const key = keyOf(edge.parent_kind, edge.parent_id);
    const parent = byKey.get(key);
    const child = byKey.get(keyOf(edge.child_kind, edge.child_id));
    if (!child || !parent) continue;
    const siblings = children.get(key) ?? [];
    const recorded = parents.get(nodeKey(child)) ?? [];
    const roles = edge.role ? [edge.role] : [];
    const known = recorded.find((entry) => entry.node === parent);
    if (known) {
      // A selfed plant is both seed and pollen parent: two edges, one drawn relationship.
      known.roles.push(...roles);
      continue;
    }
    children.set(key, [...siblings, child]);
    parents.set(nodeKey(child), [...recorded, { node: parent, roles }]);
  }
  const ordered = [...graph.nodes].sort(
    (a, b) => Number(b.in_identity) - Number(a.in_identity),
  );
  const linked = (node: GraphNode) =>
    children.has(nodeKey(node)) || parents.has(nodeKey(node));
  const independent = graph.nodes.filter(
    (node) => node.in_identity && !linked(node),
  );
  const roots = ordered.filter(
    (node) => linked(node) && !parents.has(nodeKey(node)),
  );
  // Persisted lineage is acyclic; if a cycle ever appears, its records still get shown.
  const reached = new Set<string>();
  const visit = (node: GraphNode) => {
    if (reached.has(nodeKey(node))) return;
    reached.add(nodeKey(node));
    for (const child of children.get(nodeKey(node)) ?? []) visit(child);
  };
  roots.forEach(visit);
  for (const node of ordered)
    if (linked(node) && !reached.has(nodeKey(node))) {
      roots.push(node);
      visit(node);
    }
  return { roots, independent, children, parents };
}

export interface LineItem {
  node: GraphNode;
  parent?: GraphNode;
  /** Already drawn in this line under an earlier parent: a reference, not drawn again. */
  reference: boolean;
  children: LineItem[];
}

export interface RecordedLine {
  key: string;
  root: LineItem;
  /** Every record of the line once, in reading order. */
  nodes: GraphNode[];
}

/**
 * One line per recorded start, computed fresh from the forest so rendering stays pure. Lines
 * are viewed one at a time, so each is complete: a record with parents in two lines is in
 * both. Within a line it is drawn once, at its first parent in reading order.
 */
export function recordedLines(forest: LineageForest): RecordedLine[] {
  return forest.roots.map((root) => {
    const drawn = new Map<string, GraphNode>();
    const item = (node: GraphNode, parent?: GraphNode): LineItem => {
      const key = nodeKey(node);
      if (drawn.has(key))
        return { node, parent, reference: true, children: [] };
      drawn.set(key, node);
      return {
        node,
        parent,
        reference: false,
        children: (forest.children.get(key) ?? []).map((child) =>
          item(child, node),
        ),
      };
    };
    return { key: nodeKey(root), root: item(root), nodes: [...drawn.values()] };
  });
}
