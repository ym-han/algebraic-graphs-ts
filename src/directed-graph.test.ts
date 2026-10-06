import { Brand, Order } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Algebra from './algebra.js'
import * as Expr from './expression.js'
import * as Graph from './directed-graph.js'

const direct: Algebra.Algebra<number, Graph.DirectedGraph<number>> = {
  empty: () => Graph.empty(Order.Number),
  vertex: Graph.vertex(Order.Number),
  overlay: (left, right) => left.overlay(right),
  connect: (left, right) => left.connect(right),
}

const topology = <A>(graph: Graph.DirectedGraph<A>) => ({
  vertices: Graph.vertexList(graph),
  edges: Graph.edgeList(graph),
})
const evaluate = (expression: Expr.Expr<number>) => Graph.evaluate(expression, Order.Number)

describe('directed topology', () => {
  it('reuses an order-first vertex constructor and composes independent same-order graphs', () => {
    const vertex = Graph.vertex(Order.Number)
    const left = vertex(1).connect(vertex(2))
    const right = Graph.vertex(Order.Number)(2).connect(Graph.vertex(Order.Number)(3))
    const graph = left.overlay(right)
    expect(topology(graph)).toEqual({
      vertices: [1, 2, 3],
      edges: [
        [1, 2],
        [2, 3],
      ],
    })
    expect(topology(Graph.overlay(left, right))).toEqual(topology(graph))
    expect(topology(Graph.connect(left, right))).toEqual(topology(left.connect(right)))
    expect(Graph.order(graph)).toBe(Order.Number)
    expect(topology(left)).toEqual({ vertices: [1, 2], edges: [[1, 2]] })
    expect(topology(vertex(4))).toEqual({ vertices: [4], edges: [] })
    expect(topology(Graph.empty(Order.Number).connect(left))).toEqual(topology(left))
    expect(topology(right.overlay(Graph.empty(Order.Number)))).toEqual(topology(right))
  })

  it('rejects different comparator references for both operations, including empty operands', () => {
    const equivalent: Order.Order<number> = (left, right) => Order.Number(left, right)
    const reversed: Order.Order<number> = (left, right) => Order.Number(right, left)
    for (const otherOrder of [equivalent, reversed]) {
      for (const left of [Graph.empty(Order.Number), Graph.vertex(Order.Number)(1)]) {
        for (const right of [Graph.empty(otherOrder), Graph.vertex(otherOrder)(2)]) {
          for (const [from, to] of [
            [left, right],
            [right, left],
          ] as const) {
            expect(() => from.overlay(to)).toThrow(TypeError)
            expect(() => from.connect(to)).toThrow(TypeError)
            expect(() => Graph.overlay(from, to)).toThrow(TypeError)
            expect(() => Graph.connect(from, to)).toThrow(TypeError)
          }
        }
      }
    }
  })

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
    const vertex = Graph.vertex(byId)
    const graph = vertex(first).overlay(vertex(duplicate).connect(vertex(target)))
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
    expect(topology(evaluate(left).overlay(evaluate(right)))).toEqual(expectedOverlay)
    expect(topology(evaluate(Expr.overlay(left, right)))).toEqual(expectedOverlay)
    expect(topology(evaluate(left).connect(evaluate(right)))).toEqual(expectedConnect)
    expect(topology(evaluate(Expr.connect(left, right)))).toEqual(expectedConnect)
  })

  it('explicitly reinterprets existing topology through syntax under the chosen order', () => {
    const otherOrder: Order.Order<number> = (left, right) => Order.Number(right, left)
    const other = Graph.evaluate(Expr.edge(2, 3), otherOrder)
    const graph = Graph.vertex(Order.Number)(1).connect(evaluate(Graph.toExpression(other)))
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
    const reinterpreted = Graph.evaluate(Graph.toExpression(source), byParity)
    expect(topology(reinterpreted)).toEqual({ vertices: [1], edges: [[1, 1]] })
    expect(topology(source)).toEqual({ vertices: [1, 3], edges: [[1, 3]] })
  })
})

describe('shared constructors and algebra laws', () => {
  it('builders agree across interpreters for empty, singleton and one-shot iterables', () => {
    expect(topology(Algebra.path(direct, []))).toEqual({
      vertices: [],
      edges: [],
    })
    expect(topology(Algebra.path(direct, [7]))).toEqual({
      vertices: [7],
      edges: [],
    })
    function* values() {
      yield 3
      yield 1
      yield 2
    }
    expect(topology(Algebra.path(direct, values()))).toEqual(
      topology(evaluate(Expr.path(values()))),
    )
    expect(topology(Algebra.path(direct, values()))).toEqual({
      vertices: [1, 2, 3],
      edges: [
        [1, 2],
        [3, 1],
      ],
    })
    expect(topology(Algebra.vertices(direct, values()))).toEqual({ vertices: [1, 2, 3], edges: [] })
    expect(
      topology(
        Algebra.edges(direct, [
          [1, 2],
          [1, 2],
          [2, 3],
        ]),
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

// Branding the vertex type ties a comparison rule to that type, as a Haskell newtype selects
// an Ord instance; graphs built under different vertex types then cannot be composed.
type Username = Brand.Branded<string, 'Username'>
const Username = Brand.nominal<Username>()
const usernameOrder: Order.Order<Username> = Order.mapInput(Order.String, (name: Username) =>
  name.toLowerCase(),
)

function checkBrandedVertexTypes() {
  const user = Graph.vertex(usernameOrder)
  const plain = Graph.vertex(Order.String)
  // @ts-expect-error Unbranded topology cannot join a graph whose vertices carry a brand.
  const mixed = user(Username('a')).connect(plain('b'))
  // @ts-expect-error The function forms reject the mismatch too.
  const mixedOverlay = Graph.overlay(plain('a'), user(Username('b')))
  // @ts-expect-error A plain string is not a branded vertex.
  const unbranded = user('a')
  return [mixed, mixedOverlay, unbranded]
}
void checkBrandedVertexTypes

describe('branded vertex types', () => {
  it('compose under the order chosen for the brand', () => {
    const user = Graph.vertex(usernameOrder)
    const graph = user(Username('Ada')).connect(
      user(Username('ada')).overlay(user(Username('Bob'))),
    )
    expect(topology(graph)).toEqual({
      vertices: ['Ada', 'Bob'],
      edges: [
        ['Ada', 'Ada'],
        ['Ada', 'Bob'],
      ],
    })
  })
})
