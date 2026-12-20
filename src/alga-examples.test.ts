/**
 * alga's concrete examples for the API this library shares, from
 * test/Algebra/Graph/Test/Generic.hs (instantiated at AdjacencyMap Int),
 * test/Algebra/Graph/Test/Acyclic/AdjacencyMap.hs and the matching Haddock examples.
 * Case names keep alga's expression text so each row can be grepped in alga.
 * Properties are tested in each module's test file.
 */
import { Order, Result } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Algebra from './algebra.js'
import * as Dag from './directed-acyclic-graph.js'
import * as Graph from './directed-graph.js'

type Case = readonly [name: string, actual: unknown, expected: unknown]

const examples = (cases: readonly Case[]) =>
  it.each(cases)('%s', (_, actual, expected) => expect(actual).toEqual(expected))

// alga's Num instance reads literals as vertices, `+` as overlay and `*` as connect;
// fluent `overlay`/`connect` calls below follow Haskell's precedence and associativity.
const vertex = Graph.vertex(Order.Number)
const empty = Graph.empty(Order.Number)
const algebra: Algebra.Algebra<number, Graph.DirectedGraph<number>> = {
  empty: () => empty,
  vertex,
  overlay: Graph.overlay,
  connect: Graph.connect,
}
const edge = (source: number, target: number) => Algebra.edge(algebra, source, target)
const vertices = (values: readonly number[]) => Algebra.vertices(algebra, values)
const edges = (pairs: readonly (readonly [number, number])[]) => Algebra.edges(algebra, pairs)
const path = (values: readonly number[]) => Algebra.path(algebra, values)

// alga constructors with no counterpart here, defined as alga defines them.
const circuit = (values: readonly number[]) => {
  const [first] = values
  return first === undefined ? empty : path([...values, first])
}
const clique = (values: readonly number[]) =>
  values.reduce((graph, value) => graph.connect(vertex(value)), empty)
const star = (center: number, leaves: readonly number[]) => vertex(center).connect(vertices(leaves))

// alga queries expressed through this library's vertex and edge lists.
const topology = (graph: Graph.DirectedGraph<number>) => ({
  vertices: Graph.vertexList(graph),
  edges: Graph.edgeList(graph),
})
const isEmpty = (graph: Graph.DirectedGraph<number>) => Graph.vertexList(graph).length === 0
const vertexCount = (graph: Graph.DirectedGraph<number>) => Graph.vertexList(graph).length
const edgeCount = (graph: Graph.DirectedGraph<number>) => Graph.edgeList(graph).length
const adjacencyList = (graph: Graph.DirectedGraph<number>) =>
  Graph.vertexList(graph).map((value) => [value, Graph.successors(graph, value)])

const topSort = (graph: Graph.DirectedGraph<number>) =>
  Result.match(Dag.make(graph), {
    onSuccess: (dag) => ({ order: Dag.topologicalOrder(dag) }),
    onFailure: ({ cycle }) => ({ cycle }),
  })
const isAcyclic = (graph: Graph.DirectedGraph<number>) => Result.isSuccess(Dag.make(graph))
const toAcyclic = (graph: Graph.DirectedGraph<number>) =>
  Result.match(Dag.make(graph), {
    onSuccess: (dag) => topology(Dag.toDirected(dag)),
    onFailure: () => undefined,
  })

// alga's `shrink` collapses strongly connected components; every ported use is on an
// acyclic graph, where it is the identity, so validation stands in for it.
const shrink = (graph: Graph.DirectedGraph<number>) => Result.getOrThrow(Dag.make(graph))
const emptyDag = Dag.empty(Order.Number)
const dagTopology = (dag: Dag.DirectedAcyclicGraph<number>) => topology(Dag.toDirected(dag))

describe('alga Algebra.Graph.AdjacencyMap examples', () => {
  describe('empty', () => {
    examples([
      ['isEmpty     empty == True', isEmpty(empty), true],
      ['vertexCount empty == 0', vertexCount(empty), 0],
      ['edgeCount   empty == 0', edgeCount(empty), 0],
    ])
  })

  describe('edge', () => {
    examples([
      ['vertexCount (edge 1 1) == 1', vertexCount(edge(1, 1)), 1],
      ['vertexCount (edge 1 2) == 2', vertexCount(edge(1, 2)), 2],
    ])
  })

  describe('overlay', () => {
    examples([
      ['vertexCount (overlay 1 2) == 2', vertexCount(vertex(1).overlay(vertex(2))), 2],
      ['edgeCount   (overlay 1 2) == 0', edgeCount(vertex(1).overlay(vertex(2))), 0],
    ])
  })

  describe('connect', () => {
    examples([
      ['vertexCount (connect 1 2) == 2', vertexCount(vertex(1).connect(vertex(2))), 2],
      ['edgeCount   (connect 1 2) == 1', edgeCount(vertex(1).connect(vertex(2))), 1],
    ])
  })

  describe('vertices', () => {
    examples([['vertices []            == empty', topology(vertices([])), topology(empty)]])
  })

  describe('edges', () => {
    examples([['edges []          == empty', topology(edges([])), topology(empty)]])
  })

  describe('isEmpty', () => {
    examples([
      ['isEmpty empty                       == True', isEmpty(empty), true],
      ['isEmpty (overlay empty empty)       == True', isEmpty(empty.overlay(empty)), true],
    ])
  })

  describe('vertexCount', () => {
    examples([['vertexCount empty             ==  0', vertexCount(empty), 0]])
  })

  describe('edgeCount', () => {
    examples([['edgeCount empty      == 0', edgeCount(empty), 0]])
  })

  describe('vertexList', () => {
    examples([['vertexList empty      == []', Graph.vertexList(empty), []]])
  })

  describe('edgeList', () => {
    examples([
      ['edgeList empty          == []', Graph.edgeList(empty), []],
      [
        'edgeList (star 2 [3,1]) == [(2,1), (2,3)]',
        Graph.edgeList(star(2, [3, 1])),
        [
          [2, 1],
          [2, 3],
        ],
      ],
    ])
  })

  describe('adjacencyList', () => {
    examples([
      ['adjacencyList empty          == []', adjacencyList(empty), []],
      [
        'adjacencyList (edge 1 2)     == [(1, [2]), (2, [])]',
        adjacencyList(edge(1, 2)),
        [
          [1, [2]],
          [2, []],
        ],
      ],
      [
        'adjacencyList (star 2 [3,1]) == [(1, []), (2, [1,3]), (3, [])]',
        adjacencyList(star(2, [3, 1])),
        [
          [1, []],
          [2, [1, 3]],
          [3, []],
        ],
      ],
    ])
  })

  describe('preSet', () => {
    examples([['preSet 1 (edge 1 2) == Set.empty', Graph.predecessors(edge(1, 2), 1), []]])
  })

  describe('postSet', () => {
    examples([['postSet 2 (edge 1 2) == Set.empty', Graph.successors(edge(1, 2), 2), []]])
  })

  describe('path', () => {
    examples([['path []    == empty', topology(path([])), topology(empty)]])
  })

  describe('transpose', () => {
    examples([['transpose empty       == empty', topology(Graph.reverse(empty)), topology(empty)]])
  })

  // alga's mergeVertices p v is gmap (\u -> if p u then v else u); its examples pin merging.
  describe('gmap', () => {
    const mergeVertices = (
      predicate: (value: number) => boolean,
      target: number,
      graph: Graph.DirectedGraph<number>,
    ) =>
      topology(
        Graph.mapVertices(graph, (value) => (predicate(value) ? target : value), Order.Number),
      )
    const even = (value: number) => value % 2 === 0
    examples([
      [
        'mergeVertices even 1 (0 * 2)     == 1 * 1',
        mergeVertices(even, 1, vertex(0).connect(vertex(2))),
        topology(vertex(1).connect(vertex(1))),
      ],
      [
        'mergeVertices odd  1 (3 + 4 * 5) == 4 * 1',
        mergeVertices((value) => !even(value), 1, vertex(3).overlay(vertex(4).connect(vertex(5)))),
        topology(vertex(4).connect(vertex(1))),
      ],
    ])
  })

  // alga's removeVertex x is induce (/= x); its examples pin deletion of incident edges.
  describe('induce', () => {
    const removeVertex = (removed: number, graph: Graph.DirectedGraph<number>) =>
      topology(Graph.induce(graph, (value) => value !== removed))
    examples([
      [
        'removeVertex 1 (vertex 2)       == vertex 2',
        removeVertex(1, vertex(2)),
        topology(vertex(2)),
      ],
      [
        'removeVertex 1 (edge 1 2)       == vertex 2',
        removeVertex(1, edge(1, 2)),
        topology(vertex(2)),
      ],
    ])
  })
})

describe('alga Algebra.Graph.AdjacencyMap.Algorithm examples', () => {
  // Ours returns the smallest topological order and, on failure, a simple cycle starting at
  // its smallest vertex. alga's Left is whichever cycle its DFS closes first, in DFS order.
  describe('topSort', () => {
    examples([
      [
        'topSort (1 * 2 + 3 * 1)                    == Right [3,1,2]',
        topSort(
          vertex(1)
            .connect(vertex(2))
            .overlay(vertex(3).connect(vertex(1))),
        ),
        { order: [3, 1, 2] },
      ],
      [
        'topSort (path [1..5])                      == Right [1..5]',
        topSort(path([1, 2, 3, 4, 5])),
        { order: [1, 2, 3, 4, 5] },
      ],
      [
        'topSort (3 * (1 * 4 + 2 * 5))              == Right [3,1,2,4,5]',
        topSort(
          vertex(3).connect(
            vertex(1)
              .connect(vertex(4))
              .overlay(vertex(2).connect(vertex(5))),
          ),
        ),
        { order: [3, 1, 2, 4, 5] },
      ],
      // alga: Left (2 :| [1]), the same cycle rotated.
      [
        'topSort (1 * 2 + 2 * 1)                    == Left (2 :| [1])',
        topSort(
          vertex(1)
            .connect(vertex(2))
            .overlay(vertex(2).connect(vertex(1))),
        ),
        { cycle: [1, 2] },
      ],
      // alga: Left (4 :| [3,2]), the same cycle rotated.
      [
        'topSort (path [5,4..1] + edge 2 4)         == Left (4 :| [3,2])',
        topSort(path([5, 4, 3, 2, 1]).overlay(edge(2, 4))),
        { cycle: [2, 4, 3] },
      ],
      // alga's test name says [1..5] but evaluates circuit [1..3]. alga: Left (3 :| [1,2]),
      // the same cycle rotated.
      [
        'topSort (circuit [1..5])                   == Left (3 :| [1,2])',
        topSort(circuit([1, 2, 3])),
        { cycle: [1, 2, 3] },
      ],
      // alga: Left (3 :| [2]), the 2-cycle between 2 and 3 rather than the one between 1 and 2.
      [
        'topSort (circuit [1..3] + circuit [3,2,1]) == Left (3 :| [2])',
        topSort(circuit([1, 2, 3]).overlay(circuit([3, 2, 1]))),
        { cycle: [1, 2] },
      ],
      [
        'topSort (1 * 2 + (5 + 2) * 1 + 3 * 4 * 3)  == Left (1 :| [2])',
        topSort(
          vertex(1)
            .connect(vertex(2))
            .overlay(vertex(5).overlay(vertex(2)).connect(vertex(1)))
            .overlay(vertex(3).connect(vertex(4)).connect(vertex(3))),
        ),
        { cycle: [1, 2] },
      ],
      // Not an alga test: alga's topSort documents the smallest order but returns [4,1,3,2]
      // here, placing 3 before the smaller ready vertex 2.
      [
        'topSort (edges [(1,3),(4,1),(4,2)])         == Right [4,1,2,3]',
        topSort(
          edges([
            [1, 3],
            [4, 1],
            [4, 2],
          ]),
        ),
        { order: [4, 1, 2, 3] },
      ],
    ])
  })

  describe('isAcyclic', () => {
    examples([
      [
        'isAcyclic (1 * 2 + 3 * 1) == True',
        isAcyclic(
          vertex(1)
            .connect(vertex(2))
            .overlay(vertex(3).connect(vertex(1))),
        ),
        true,
      ],
      [
        'isAcyclic (1 * 2 + 2 * 1) == False',
        isAcyclic(
          vertex(1)
            .connect(vertex(2))
            .overlay(vertex(2).connect(vertex(1))),
        ),
        false,
      ],
    ])
  })
})

describe('alga Algebra.Graph.Acyclic.AdjacencyMap examples', () => {
  const oneTwo = shrink(vertex(1).connect(vertex(2)))

  describe('fromAcyclic', () => {
    examples([
      ['fromAcyclic empty                == empty', dagTopology(emptyDag), topology(empty)],
      // alga's test name says 1 * 3 * 2 == star 1 [2,3] but evaluates 1 * 3 + 2 on both sides.
      [
        'fromAcyclic (shrink $ 1 * 3 * 2) == star 1 [2,3]',
        dagTopology(shrink(vertex(1).connect(vertex(3)).overlay(vertex(2)))),
        topology(vertex(1).connect(vertex(3)).overlay(vertex(2))),
      ],
    ])
  })

  describe('queries', () => {
    const graph = Dag.toDirected(oneTwo)
    const emptyGraph = Dag.toDirected(emptyDag)
    examples([
      ['isEmpty     empty == True', isEmpty(emptyGraph), true],
      ['vertexCount empty == 0', vertexCount(emptyGraph), 0],
      ['edgeCount   empty == 0', edgeCount(emptyGraph), 0],
      ['hasEdge 1 2 (shrink $ 1 * 2) == True', Graph.hasEdge(graph, 1, 2), true],
      ['edgeCount (shrink $ 1 * 2) == 1', edgeCount(graph), 1],
      ['vertexList empty      == []', Graph.vertexList(emptyGraph), []],
      ['edgeList empty            == []', Graph.edgeList(emptyGraph), []],
      [
        'edgeList (shrink $ 2 * 1) == [(2,1)]',
        Graph.edgeList(Dag.toDirected(shrink(vertex(2).connect(vertex(1))))),
        [[2, 1]],
      ],
      ['adjacencyList empty            == []', adjacencyList(emptyGraph), []],
      [
        'adjacencyList (shrink $ 1 * 2) == [(1, [2]), (2, [])]',
        adjacencyList(graph),
        [
          [1, [2]],
          [2, []],
        ],
      ],
      ['preSet 1 (shrink $ 1 * 2) == Set.empty', Graph.predecessors(graph, 1), []],
      ['preSet 2 (shrink $ 1 * 2) == Set.fromList [1]', Graph.predecessors(graph, 2), [1]],
      ['postSet 1 (shrink $ 1 * 2) == Set.fromList [2]', Graph.successors(graph, 1), [2]],
      ['postSet 2 (shrink $ 1 * 2) == Set.empty', Graph.successors(graph, 2), []],
    ])
  })

  // alga's removeVertex x is induce (/= x) on acyclic graphs too.
  describe('induce', () => {
    const removeVertex = (removed: number, dag: Dag.DirectedAcyclicGraph<number>) =>
      dagTopology(Dag.induce(dag, (value) => value !== removed))
    examples([
      [
        'removeVertex 1 (vertex 2)       == vertex 2',
        removeVertex(1, Dag.vertex(Order.Number)(2)),
        topology(vertex(2)),
      ],
      ['removeVertex 1 (shrink $ 1 * 2) == vertex 2', removeVertex(1, oneTwo), topology(vertex(2))],
    ])
  })

  describe('transpose', () => {
    examples([
      ['transpose empty       == empty', dagTopology(Dag.reverse(emptyDag)), topology(empty)],
    ])
  })

  describe('topSort', () => {
    examples([
      ['topSort empty                          == []', Dag.topologicalOrder(emptyDag), []],
      [
        'topSort (shrink $ 1 * (2 + 4) + 3 * 4) == [1, 2, 3, 4]',
        Dag.topologicalOrder(
          shrink(
            vertex(1)
              .connect(vertex(2).overlay(vertex(4)))
              .overlay(vertex(3).connect(vertex(4))),
          ),
        ),
        [1, 2, 3, 4],
      ],
    ])
  })

  describe('toAcyclic', () => {
    examples([
      [
        'toAcyclic (path    [1,2,3]) == Just (shrink $ 1 * 2 + 2 * 3)',
        toAcyclic(path([1, 2, 3])),
        dagTopology(
          shrink(
            vertex(1)
              .connect(vertex(2))
              .overlay(vertex(2).connect(vertex(3))),
          ),
        ),
      ],
      [
        'toAcyclic (clique  [3,2,1]) == Just (transpose (shrink $ 1 * 2 * 3))',
        toAcyclic(clique([3, 2, 1])),
        dagTopology(Dag.reverse(shrink(vertex(1).connect(vertex(2)).connect(vertex(3))))),
      ],
      ['toAcyclic (circuit [1,2,3]) == Nothing', toAcyclic(circuit([1, 2, 3])), undefined],
    ])
  })
})
