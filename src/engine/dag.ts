import type { ConceptNode } from '../types/benchmark';

export interface DagIndex {
  prereqsOf: Map<string, string[]>;
  dependentsOf: Map<string, string[]>;
  nodeById: Map<string, ConceptNode>;
  topoOrder: string[];
  depthById: Map<string, number>;
  crossDomainEdges: Array<{ from: string; to: string }>;
  totalEdges: number;
  isAcyclic: boolean;
}

export function buildDagIndex(nodes: ConceptNode[]): DagIndex {
  const nodeById = new Map<string, ConceptNode>();
  const prereqsOf = new Map<string, string[]>();
  const dependentsOf = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const n of nodes) {
    nodeById.set(n.id, n);
    prereqsOf.set(n.id, [...(n.prerequisites ?? [])]);
    dependentsOf.set(n.id, []);
    inDegree.set(n.id, 0);
  }

  const crossDomainEdges: Array<{ from: string; to: string }> = [];
  let totalEdges = 0;

  for (const n of nodes) {
    for (const p of n.prerequisites ?? []) {
      if (!nodeById.has(p)) continue;
      dependentsOf.get(p)!.push(n.id);
      inDegree.set(n.id, (inDegree.get(n.id) ?? 0) + 1);
      totalEdges++;
      if (nodeById.get(p)!.domain_id !== n.domain_id) {
        crossDomainEdges.push({ from: p, to: n.id });
      }
    }
  }

  // Kahn's topological sort + longest prerequisite depth
  const queue: string[] = [];
  const depthById = new Map<string, number>();
  for (const n of nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      queue.push(n.id);
      depthById.set(n.id, 0);
    }
  }

  const topoOrder: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    topoOrder.push(u);
    const uDepth = depthById.get(u) ?? 0;
    for (const v of dependentsOf.get(u) ?? []) {
      depthById.set(v, Math.max(depthById.get(v) ?? 0, uDepth + 1));
      const next = (inDegree.get(v) ?? 0) - 1;
      inDegree.set(v, next);
      if (next === 0) queue.push(v);
    }
  }

  return {
    prereqsOf,
    dependentsOf,
    nodeById,
    topoOrder,
    depthById,
    crossDomainEdges,
    totalEdges,
    isAcyclic: topoOrder.length === nodes.length,
  };
}

export function getPrereqsByHop(
  dag: DagIndex,
  nodeId: string,
  maxHops = 2
): Array<{ id: string; hop: number }> {
  const visited = new Set<string>([nodeId]);
  const results: Array<{ id: string; hop: number }> = [];
  let frontier: string[] = [nodeId];

  for (let hop = 1; hop <= maxHops; hop++) {
    const nextFrontier: string[] = [];
    for (const cur of frontier) {
      for (const p of dag.prereqsOf.get(cur) ?? []) {
        if (!visited.has(p)) {
          visited.add(p);
          results.push({ id: p, hop });
          nextFrontier.push(p);
        }
      }
    }
    frontier = nextFrontier;
  }
  return results;
}

export function getDirectDependents(dag: DagIndex, nodeId: string): string[] {
  return [...(dag.dependentsOf.get(nodeId) ?? [])];
}

export function getDirectPrerequisites(dag: DagIndex, nodeId: string): string[] {
  return [...(dag.prereqsOf.get(nodeId) ?? [])];
}
