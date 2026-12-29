import { Array as Arr, Graph as EffectGraph, Option, Order, Result } from 'effect'
import * as gs from '@hegeldev/hegel/generators'
import { describe, expect, it } from 'vitest'
import * as Dag from './directed-acyclic-graph.js'
import * as Graph from './directed-graph.js'
import { fromDirectedGraph } from './effect-graph.js'
import { arbitraryRelation, label, property } from './test-support/generators.js'
import { fromRelation } from './test-support/model.js'

const nodesOf = <A>(graph: EffectGraph.DirectedGraph<A, unknown>) =>
  Array.from(EffectGraph.nodes(graph))
const edgesOf = <A, E>(graph: EffectGraph.DirectedGraph<A, E>) =>
  Array.from(EffectGraph.edges(graph))

describe('fromDirectedGraph', () => {
  it('numbers nodes by vertexList position and edges by edgeList, with endpoints as edge data', () => {
    property((tc) => {
      const graph = fromRelation(tc.draw(arbitraryRelation))
      const vertices = Graph.vertexList(graph)
      const converted = fromDirectedGraph(graph)

      expect(nodesOf(converted.graph)).toEqual(vertices.map((value, index) => [index, value]))
      const edges = edgesOf(converted.graph)
      expect(edges.map(([, edge]) => edge.data)).toEqual(Graph.edgeList(graph))
      // Edge data agrees with the nodes the edge connects
      for (const [, { source, target, data }] of edges) {
        expect([vertices[source], vertices[target]]).toEqual(data)
      }
    })
  })

  it('gives Effect the same acyclicity as ours', () => {
    property((tc) => {
      const graph = fromRelation(tc.draw(arbitraryRelation))
      expect(EffectGraph.isAcyclic(fromDirectedGraph(graph).graph)).toBe(
        Result.isSuccess(Dag.make(graph)),
      )
    })
  })

  it('maps the empty graph to an empty Effect graph and preserves self-loops', () => {
    const empty = fromDirectedGraph(Graph.empty(Order.Number))
    expect(EffectGraph.nodeCount(empty.graph)).toBe(0)
    expect(EffectGraph.edgeCount(empty.graph)).toBe(0)

    const loop = fromDirectedGraph(fromRelation({ vertices: [7], edges: [[7, 7]] }))
    expect(edgesOf(loop.graph)).toEqual([[0, { source: 0, target: 0, data: [7, 7] }]])
    expect(EffectGraph.isAcyclic(loop.graph)).toBe(false)
  })

  it('lets Effect algorithms read edge data, with nodeIndex locating the endpoints', () => {
    const graph = fromRelation({
      vertices: [],
      edges: [
        [1, 2],
        [2, 5],
        [1, 5],
      ],
    })
    const converted = fromDirectedGraph(graph)
    const route = EffectGraph.dijkstra(converted.graph, {
      source: Option.getOrThrow(converted.nodeIndex(1)),
      target: Option.getOrThrow(converted.nodeIndex(5)),
      cost: ([source, target]) => (target - source) ** 2,
    })
    // Squared gaps make the detour 1 -> 2 -> 5 (1 + 9) cheaper than the direct edge (16)
    expect(Option.map(route, ({ distance }) => distance)).toEqual(Option.some(10))
  })

  it('keeps edge data as the converted endpoints after Graph.reverse', () => {
    const { graph } = fromDirectedGraph(fromRelation({ vertices: [], edges: [[1, 2]] }))
    const reversed = EffectGraph.mutate(graph, (mutable) => void EffectGraph.reverse(mutable))

    // Effect swaps the edge's direction but not its data
    expect(edgesOf(reversed)).toEqual([[0, { source: 1, target: 0, data: [1, 2] }]])
  })
})

describe('nodeIndex', () => {
  it('addresses the node holding the value in the converted graph, and is none for absent values', () => {
    property((tc) => {
      const graph = fromRelation(tc.draw(arbitraryRelation))
      const converted = fromDirectedGraph(graph)
      const query = tc.draw(label)

      const found = converted.nodeIndex(query)
      if (Graph.hasVertex(graph, query)) {
        const index = Option.getOrThrow(found)
        expect(Option.getOrThrow(EffectGraph.getNode(converted.graph, index))).toBe(query)
      } else {
        expect(found).toEqual(Option.none())
      }
    })
  })

  it('uses comparator identity and the stored representatives, not object identity', () => {
    property((tc) => {
      type Tagged = { id: number; tag: string }
      // Descending, so node position differs from insertion order
      const byIdDescending = Order.flip(Order.mapInput(Order.Number, (value: Tagged) => value.id))
      const ids = tc.draw(gs.arrays(label, { maxSize: 8, unique: true }))
      const explicit = ids
        .filter((_, i) => i % 2 === 0)
        .map((id): Tagged => ({ id, tag: 'vertex' }))
      const edges = Arr.zip(ids, ids.slice(1)).map(([a, b]): [Tagged, Tagged] => [
        { id: a, tag: 'edge' },
        { id: b, tag: 'edge' },
      ])
      const graph = Graph.fromVerticesAndEdges(explicit, edges, byIdDescending)
      const { graph: effect, nodeIndex } = fromDirectedGraph(graph)

      // Expected representative per id: the first given, explicit vertices before edge endpoints
      const retained = new Map<number, Tagged>()
      for (const value of [...explicit, ...edges.flat()]) {
        if (!retained.has(value.id)) retained.set(value.id, value)
      }

      const nodes = nodesOf(effect)
      expect(nodes.map(([, value]) => value.id)).toEqual([...ids].sort(Order.flip(Order.Number)))
      for (const [, value] of nodes) expect(value).toBe(retained.get(value.id))
      for (const [, { data }] of edgesOf(effect)) {
        expect(data[0]).toBe(retained.get(data[0].id))
        expect(data[1]).toBe(retained.get(data[1].id))
      }

      for (const id of ids) {
        const index = Option.getOrThrow(nodeIndex({ id, tag: 'query' }))
        expect(Option.getOrThrow(EffectGraph.getNode(effect, index))).toBe(retained.get(id))
      }

      const absent = tc.draw(label)
      expect(Option.isSome(nodeIndex({ id: absent, tag: 'query' }))).toBe(ids.includes(absent))
    })
  })
})
