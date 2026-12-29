/**
 * One-way bridge to Effect's index-based `Graph`, for its algorithms and diagram export.
 * Modelled on alga's `Data.Graph.Typed`, which bridges to `containers`' `Data.Graph`.
 */
/* oxlint-disable typescript/no-non-null-assertion -- vertices are addressed by position, and positions index arrays of the same length by construction */
import { Graph, Option } from 'effect'
import type { DirectedGraph } from './directed-graph.js'
import { indexOf, stateOf } from './internal/topology.js'

/** An Effect graph together with the lookup from vertices to its nodes. */
export interface Converted<A> {
  /**
   * Node `i` holds `vertexList(source)[i]`; edge `k` joins the endpoints of `edgeList(source)[k]`
   * and carries that pair as its data. `Graph.reverse` swaps endpoints but not this data,
   * so reverse the `DirectedGraph` before converting instead.
   */
  readonly graph: Graph.DirectedGraph<A, readonly [A, A]>
  /**
   * The node holding `value`, found by the source graph's comparator. Also valid in Effect
   * graphs derived from `graph` that keep node indices (`inducedSubgraph`, `filterNodes`),
   * but not in ones that renumber (`sum`, `neighborhood`). Removed nodes' indices dangle.
   */
  readonly nodeIndex: (value: A) => Option.Option<Graph.NodeIndex>
}

export function fromDirectedGraph<A>(source: DirectedGraph<A>): Converted<A> {
  const { vertices, successors, order } = stateOf(source)
  const edges: Graph.IndexedEdge<readonly [A, A]>[] = []
  successors.forEach((targets, from) => {
    for (const to of targets) {
      const data = Object.freeze([vertices[from]!, vertices[to]!] as const)
      edges.push({ index: edges.length, source: from, target: to, data })
    }
  })
  const graph = Graph.fromSnapshot({
    type: 'directed',
    nodes: vertices.map((data, index) => ({ index, data })),
    edges,
  })
  return Object.freeze({
    graph,
    nodeIndex: (value: A) => {
      const index = indexOf(vertices, value, order)
      return index < 0 ? Option.none() : Option.some(index)
    },
  })
}
