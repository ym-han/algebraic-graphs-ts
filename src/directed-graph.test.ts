import { Order } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Algebra from './algebra.js'
import * as Expr from './expression.js'
import * as Graph from './directed-graph.js'

const topology = <A>(graph: Graph.DirectedGraph<A>) => ({
  vertices: Graph.vertexList(graph),
  edges: Graph.edgeList(graph),
})
const evaluate = (expression: Expr.Expr<number>) => Graph.evaluate(expression, Order.Number)

describe('directed topology', () => {
  it('connect retains operand edges and adds the complete directed cross product', () => {
    const graph = evaluate(Expr.connect(Expr.edge(1, 2), Expr.vertices([2, 3])))
    expect(topology(graph)).toEqual({
      vertices: [1, 2, 3],
      edges: [
        [1, 2],
        [1, 3],
        [2, 2],
        [2, 3],
      ],
    })
    expect(Graph.successors(graph, 2)).toEqual([2, 3])
    expect(Graph.predecessors(graph, 2)).toEqual([1, 2])
    expect(Graph.successors(graph, 99)).toEqual([])
    expect(Graph.predecessors(graph, 99)).toEqual([])
    expect(Graph.hasEdge(graph, 2, 1)).toBe(false)
  })

  it('uses supplied order for fresh-object identity and keeps the first representative', () => {
    const byId = Order.mapInput(Order.Number, (value: { id: number; label: string }) => value.id)
    const first = { id: 1, label: 'first' }
    const duplicate = { id: 1, label: 'later' }
    const target = { id: 2, label: 'target' }
    const graph = Graph.evaluate(
      Expr.overlay(Expr.vertex(first), Expr.edge(duplicate, target)),
      byId,
    )
    expect(Graph.vertexList(graph)).toEqual([first, target])
    expect(Graph.vertexList(graph)[0]).toBe(first)
    expect(Graph.hasVertex(graph, { id: 1, label: 'query' })).toBe(true)
    expect(Graph.hasEdge(graph, duplicate, { id: 2, label: 'query' })).toBe(true)
    expect(Graph.successors(graph, duplicate)).toEqual([target])
    expect(Graph.predecessors(graph, target)).toEqual([first])
  })

  it('honors a custom order that places undefined before other vertices', () => {
    const compare: Order.Order<number | undefined> = (left, right) =>
      left === undefined
        ? right === undefined
          ? 0
          : -1
        : right === undefined
          ? 1
          : Order.Number(left, right)
    const graph = Graph.evaluate(Expr.path<number | undefined>([2, undefined, 1]), compare)
    expect(Graph.vertexList(graph)).toEqual([undefined, 1, 2])
    expect(Graph.hasEdge(graph, 2, undefined)).toBe(true)
    expect(Graph.hasEdge(graph, undefined, 1)).toBe(true)
    expect(Graph.predecessors(graph, undefined)).toEqual([2])
  })

  it('owns input collections and protects returned topology from mutation', () => {
    const vertices = [3]
    const pair: [number, number] = [1, 2]
    const edges = [pair]
    const graph = Graph.fromVerticesAndEdges(vertices, edges, Order.Number)
    vertices.push(4)
    pair[1] = 9
    edges.length = 0
    // Both frozen views and defensive copies satisfy the ownership contract.
    for (const attempt of [
      () => (Graph.vertexList(graph) as number[]).push(8),
      () => (Graph.edgeList(graph) as [number, number][]).splice(0),
      () => {
        ;(Graph.edgeList(graph)[0] as [number, number])[1] = 8
      },
      () => (Graph.successors(graph, 1) as number[]).push(8),
      () => (Graph.predecessors(graph, 2) as number[]).push(8),
    ]) {
      try {
        attempt()
      } catch {
        /* A frozen view rejects mutation. */
      }
    }
    expect(topology(graph)).toEqual({ vertices: [1, 2, 3], edges: [[1, 2]] })
    expect(Graph.successors(graph, 1)).toEqual([2])
    expect(Graph.predecessors(graph, 2)).toEqual([1])
  })

  it('induce, reverse and mapping preserve exact relations and isolated vertices', () => {
    const graph = evaluate(Expr.overlay(Expr.path([1, 2, 3]), Expr.vertex(4)))
    const visited: number[] = []
    expect(
      topology(
        Graph.induce(graph, (value) => {
          visited.push(value)
          return value !== 2
        }),
      ),
    ).toEqual({ vertices: [1, 3, 4], edges: [] })
    expect(visited).toEqual([1, 2, 3, 4])
    expect(topology(Graph.reverse(graph))).toEqual({
      vertices: [1, 2, 3, 4],
      edges: [
        [2, 1],
        [3, 2],
      ],
    })
    const mapped: number[] = []
    expect(
      topology(
        Graph.mapVertices(
          graph,
          (value) => {
            mapped.push(value)
            return value === 3 ? 1 : value
          },
          Order.Number,
        ),
      ),
    ).toEqual({
      vertices: [1, 2, 4],
      edges: [
        [1, 2],
        [2, 1],
      ],
    })
    expect(mapped).toEqual([1, 2, 3, 4])
    expect(topology(graph)).toEqual({
      vertices: [1, 2, 3, 4],
      edges: [
        [1, 2],
        [2, 3],
      ],
    })
    expect(topology(evaluate(Graph.toExpression(graph)))).toEqual(topology(graph))
  })

  it('compares topology under the explicit order, including semantic emptiness', () => {
    expect(
      Graph.equals(
        evaluate(Expr.empty()),
        evaluate(Expr.overlay(Expr.empty(), Expr.empty())),
        Order.Number,
      ),
    ).toBe(true)
    expect(Graph.equals(evaluate(Expr.edge(1, 2)), evaluate(Expr.edge(2, 1)), Order.Number)).toBe(
      false,
    )
    const path = Expr.path([1, 2, 3])
    expect(
      Graph.equals(evaluate(path), evaluate(Expr.overlay(path, Expr.edge(1, 3))), Order.Number),
    ).toBe(false)
    const mergeAll: Order.Order<number> = () => 0
    expect(Graph.equals(evaluate(Expr.edge(1, 2)), evaluate(Expr.edge(3, 4)), mergeAll)).toBe(true)
    expect(Graph.equals(evaluate(Expr.vertex(1)), evaluate(Expr.edge(1, 1)), Order.Number)).toBe(
      false,
    )
  })

  it('both interpreters preserve operand edges during overlay and connect', () => {
    const left = Expr.edge(1, 2)
    const right = Expr.edge(3, 2)
    const expectedOverlay = {
      vertices: [1, 2, 3],
      edges: [
        [1, 2],
        [3, 2],
      ],
    }
    const expectedConnect = {
      vertices: [1, 2, 3],
      edges: [
        [1, 2],
        [1, 3],
        [2, 2],
        [2, 3],
        [3, 2],
      ],
    }
    expect(
      topology(
        Graph.build(Order.Number, (algebra) =>
          algebra.overlay(Expr.fold(left, algebra), Expr.fold(right, algebra)),
        ),
      ),
    ).toEqual(expectedOverlay)
    expect(topology(evaluate(Expr.overlay(left, right)))).toEqual(expectedOverlay)
    expect(
      topology(
        Graph.build(Order.Number, (algebra) =>
          algebra.connect(Expr.fold(left, algebra), Expr.fold(right, algebra)),
        ),
      ),
    ).toEqual(expectedConnect)
    expect(topology(evaluate(Expr.connect(left, right)))).toEqual(expectedConnect)
  })

  it('explicitly reinterprets existing topology through syntax inside the chosen scope', () => {
    const otherOrder: Order.Order<number> = (left, right) => Order.Number(right, left)
    const other = Graph.evaluate(Expr.edge(2, 3), otherOrder)
    const graph = Graph.build(Order.Number, (algebra) =>
      algebra.connect(algebra.vertex(1), Expr.fold(Graph.toExpression(other), algebra)),
    )
    expect(topology(graph)).toEqual({
      vertices: [1, 2, 3],
      edges: [
        [1, 2],
        [1, 3],
        [2, 3],
      ],
    })
    expect(Graph.vertexList(other)).toEqual([3, 2])
  })

  it('can reinterpret distinct source vertices as one selected identity', () => {
    const source = evaluate(Expr.edge(1, 3))
    const byParity = Order.mapInput(Order.Number, (value: number) => value % 2)
    const reinterpreted = Graph.build(byParity, (algebra) =>
      Expr.fold(Graph.toExpression(source), algebra),
    )
    expect(topology(reinterpreted)).toEqual({ vertices: [1], edges: [[1, 1]] })
    expect(topology(source)).toEqual({ vertices: [1, 3], edges: [[1, 3]] })
  })
})

describe('shared constructors and algebra laws', () => {
  it('builders agree across interpreters for empty, singleton and one-shot iterables', () => {
    expect(topology(Graph.build(Order.Number, (direct) => Algebra.path(direct, [])))).toEqual({
      vertices: [],
      edges: [],
    })
    expect(topology(Graph.build(Order.Number, (direct) => Algebra.path(direct, [7])))).toEqual({
      vertices: [7],
      edges: [],
    })
    function* values() {
      yield 3
      yield 1
      yield 2
    }
    expect(topology(Graph.build(Order.Number, (direct) => Algebra.path(direct, values())))).toEqual(
      topology(evaluate(Expr.path(values()))),
    )
    expect(topology(Graph.build(Order.Number, (direct) => Algebra.path(direct, values())))).toEqual(
      {
        vertices: [1, 2, 3],
        edges: [
          [1, 2],
          [3, 1],
        ],
      },
    )
    expect(
      topology(Graph.build(Order.Number, (direct) => Algebra.vertices(direct, values()))),
    ).toEqual({ vertices: [1, 2, 3], edges: [] })
    expect(
      topology(
        Graph.build(Order.Number, (direct) =>
          Algebra.edges(direct, [
            [1, 2],
            [1, 2],
            [2, 3],
          ]),
        ),
      ),
    ).toEqual(topology(evaluate(Expr.path([1, 2, 3]))))
    const undefinedOrder: Order.Order<undefined> = () => 0
    expect(
      Graph.edgeList(Graph.evaluate(Expr.path([undefined, undefined]), undefinedOrder)),
    ).toEqual([[undefined, undefined]])
  })

  it('satisfies the algebra laws on varied overlapping, cyclic and empty operands', () => {
    const cases = [
      Expr.empty<number>(),
      Expr.vertex(1),
      Expr.edge(1, 2),
      Expr.edge(2, 1),
      Expr.edge(2, 2),
    ]
    const same = (left: Expr.Expr<number>, right: Expr.Expr<number>) =>
      expect(topology(evaluate(left))).toEqual(topology(evaluate(right)))
    for (const x of cases) {
      same(Expr.overlay(x, x), x)
      same(Expr.overlay(x, Expr.empty()), x)
      same(Expr.connect(x, Expr.empty()), x)
      same(Expr.connect(Expr.empty(), x), x)
      for (const y of cases) {
        same(Expr.overlay(x, y), Expr.overlay(y, x))
        for (const z of cases) {
          same(Expr.overlay(x, Expr.overlay(y, z)), Expr.overlay(Expr.overlay(x, y), z))
          same(Expr.connect(x, Expr.connect(y, z)), Expr.connect(Expr.connect(x, y), z))
          same(
            Expr.connect(x, Expr.overlay(y, z)),
            Expr.overlay(Expr.connect(x, y), Expr.connect(x, z)),
          )
          same(
            Expr.connect(Expr.overlay(x, y), z),
            Expr.overlay(Expr.connect(x, z), Expr.connect(y, z)),
          )
          same(
            Expr.connect(x, Expr.connect(y, z)),
            Expr.overlay(Expr.connect(x, y), Expr.overlay(Expr.connect(x, z), Expr.connect(y, z))),
          )
        }
      }
    }
  })
})

// Each build callback must work for its own abstract fragment type.
function checkBuildScope(foreign: Graph.DirectedGraph<number>) {
  Graph.build(Order.Number, (algebra) => {
    // @ts-expect-error Evaluated graphs cannot be mixed with scoped fragments.
    return algebra.overlay(algebra.vertex(1), foreign)
  })
  Graph.build(Order.Number, (algebra) => {
    // @ts-expect-error Expression nodes must be interpreted before composition.
    return algebra.connect(Expr.vertex(1), algebra.vertex(2))
  })
  // @ts-expect-error The callback must return a fragment from its interpretation.
  Graph.build(Order.Number, () => foreign)
  Graph.build(Order.Number, (outer) => {
    Graph.build(Order.Number, (inner) => {
      // @ts-expect-error Independent build scopes cannot exchange fragments.
      return inner.overlay(inner.vertex(1), outer.vertex(2))
    })
    return outer.empty()
  })
}
void checkBuildScope
