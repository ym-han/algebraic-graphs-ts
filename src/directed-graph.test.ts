import { Array as Arr, Brand, Order } from 'effect'
import * as gs from '@hegeldev/hegel/generators'
import { describe, expect, it } from 'vitest'
import * as Algebra from './algebra.js'
import * as Expr from './expression.js'
import * as Graph from './directed-graph.js'
import * as Dag from './directed-acyclic-graph.js'
import {
  type Relation,
  type Tagged,
  byId,
  direct,
  directAlgebra,
  evaluate,
  expectCallsInOrder,
  expectDagResult,
  expectFirstSources,
  expectQueries,
  expectRepresentatives,
  findOrFail,
  fromRelation,
  mappedRelation,
  meaning,
  occurrences,
  relation,
  representatives,
  topology,
} from './test-support/model.js'
import {
  arbitraryRelation,
  drawFunction,
  expression,
  label,
  labels,
  property,
} from './test-support/generators.js'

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

  it('merges interleaved vertex sets, keeping left objects on ties and right ones otherwise', () => {
    type Item = { id: number; side: string }
    const left = [2, 4].map((id): Item => ({ id, side: 'L' }))
    const right = [1, 2, 3].map((id): Item => ({ id, side: 'R' }))
    const make = (items: Item[]) => Graph.fromVerticesAndEdges<Item>(items, [], byId)
    for (const combine of [Graph.overlay, Graph.connect]) {
      const vertices = Graph.vertexList(combine(make(left), make(right)))
      expect(vertices.map((item) => `${item.side}${item.id}`)).toEqual(['R1', 'L2', 'R3', 'L4'])
      // Same objects, not equal copies.
      expect(vertices).toEqual([right[0], left[0], right[2], left[1]])
      expect(vertices.every((item) => [...left, ...right].includes(item))).toBe(true)
    }
  })

  it('terminates when a comparator returns NaN (outside the Order contract), taking the left value', () => {
    const vertex = Graph.vertex(((a: number, b: number) => a - b) as Order.Order<number>)
    expect(topology(vertex(NaN).overlay(vertex(1)))).toEqual({ vertices: [NaN, 1], edges: [] })
    expect(topology(vertex(NaN).connect(vertex(1)))).toEqual({
      vertices: [NaN, 1],
      edges: [[NaN, 1]],
    })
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

  it('uses fresh-object comparator identity and retains the first encountered representative', () => {
    property((tc) => {
      const ids = tc.draw(gs.arrays(label, { maxSize: 25 }), 'ids')
      const values = ids.map((id, occurrence) => ({ id, occurrence }))
      const byId = Order.mapInput(
        Order.Number,
        (value: { id: number; occurrence: number }) => value.id,
      )
      const graph = Graph.evaluate(Expr.path(values), byId)
      const expected = relation(ids, Arr.zip(ids, ids.slice(1)))
      expect(Graph.vertexList(graph).map(({ id }) => id)).toEqual(expected.vertices)
      expect(Graph.edgeList(graph).map(([a, b]) => [a.id, b.id])).toEqual(expected.edges)
      for (const value of Graph.vertexList(graph)) {
        expect(value).toBe(values.find(({ id }) => id === value.id))
        expect(Graph.hasVertex(graph, { id: value.id, occurrence: -1 })).toBe(true)
        expect(
          Graph.successors(graph, { id: value.id, occurrence: -1 }).map(({ id }) => id),
        ).toEqual(expected.edges.filter(([a]) => a === value.id).map(([, b]) => b))
      }
    })
  })

  it('keeps first representatives and calls back once per vertex in comparator order', () => {
    property((tc) => {
      const node = tc.draw(expression, 'node')
      const keep = drawFunction(tc, gs.booleans(), 'keep')
      const f = drawFunction(tc, label, 'f')
      let occurrence = 0
      const tagged = Expr.map(node, (id): Tagged => ({ id, occurrence: occurrence++ }))
      const first = representatives(occurrences(tagged), ({ id }) => id)
      const graph = Graph.evaluate(tagged, byId)
      const vertices = Graph.vertexList(graph)
      expectRepresentatives(vertices, first)
      // Fluent composition retains left-operand representatives, matching evaluation.
      expectRepresentatives(Graph.vertexList(Expr.fold(tagged, directAlgebra<Tagged>(byId))), first)
      const induced = expectCallsInOrder(
        vertices,
        ({ id }) => keep(id),
        (callback) => Graph.induce(graph, callback),
      )
      for (const derived of [induced, Graph.reverse(graph)]) {
        expectRepresentatives(
          [...Graph.vertexList(derived), ...Graph.edgeList(derived).flat()],
          first,
        )
      }
      const mapped = expectCallsInOrder(
        vertices,
        (source) => ({ id: f(source.id), source }),
        (callback) => Graph.mapVertices(graph, callback, byId),
      )
      expectFirstSources(Graph.vertexList(mapped), vertices, f)
    })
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
    expect(Graph.order(Graph.reverse(graph))).toBe(Order.Number)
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
    // An injective map that reverses the vertex order must renumber edges and predecessors.
    const negated = Graph.mapVertices(graph, (value) => -value, Order.Number)
    expect(topology(negated)).toEqual({
      vertices: [-4, -3, -2, -1],
      edges: [
        [-2, -3],
        [-1, -2],
      ],
    })
    expect(Graph.successors(negated, -2)).toEqual([-3])
    expect(Graph.predecessors(negated, -3)).toEqual([-2])
    expect(Graph.predecessors(negated, -1)).toEqual([])
    expect(topology(graph)).toEqual({
      vertices: [1, 2, 3, 4],
      edges: [
        [1, 2],
        [2, 3],
      ],
    })
    expect(topology(evaluate(Graph.toExpression(graph)))).toEqual(topology(graph))
  })

  it('preserves exact topology under reverse, induce, mapping and expression round trips', () => {
    property((tc) => {
      const expected = tc.draw(arbitraryRelation, 'expected')
      const keep = drawFunction(tc, gs.booleans(), 'keep')
      const f = drawFunction(tc, label, 'f')
      const graph = fromRelation(expected)
      expect(topology(Graph.reverse(graph))).toEqual(
        relation(
          expected.vertices,
          expected.edges.map(([a, b]) => [b, a]),
        ),
      )
      expect(topology(Graph.reverse(Graph.reverse(graph)))).toEqual(expected)
      expect(topology(Graph.induce(graph, keep))).toEqual(
        relation(
          expected.vertices.filter((value) => keep(value)),
          expected.edges.filter(([a, b]) => keep(a) && keep(b)),
        ),
      )
      expect(topology(Graph.mapVertices(graph, f, Order.Number))).toEqual(
        mappedRelation(expected, f),
      )
      expect(topology(evaluate(Graph.toExpression(graph)))).toEqual(expected)
      expect(topology(graph)).toEqual(expected)
    })
  })

  it.each([
    ['order-preserving injection', (x: number) => x * 10],
    ['order-reversing injection', (x: number) => 10 - x],
    ['merging map', (x: number) => Math.trunc(x / 2)],
    ['constant map', () => 0],
  ])('mapVertices matches the mapped relation %s', (_name, map) => {
    property((tc) => {
      const expected = tc.draw(arbitraryRelation, 'expected')
      expect(topology(Graph.mapVertices(fromRelation(expected), map, Order.Number))).toEqual(
        mappedRelation(expected, map),
      )
    })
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

  it('compares exact relations symmetrically, including equal graphs built in different orders', () => {
    property((tc) => {
      const left = tc.draw(arbitraryRelation, 'left')
      const right = tc.draw(arbitraryRelation, 'right')
      const expected = JSON.stringify(left) === JSON.stringify(right)
      expect(Graph.equals(fromRelation(left), fromRelation(right), Order.Number)).toBe(expected)
      expect(Graph.equals(fromRelation(right), fromRelation(left), Order.Number)).toBe(expected)
      expect(
        Graph.equals(
          fromRelation(left),
          Graph.fromVerticesAndEdges(
            left.vertices.toReversed(),
            left.edges.toReversed(),
            Order.Number,
          ),
          Order.Number,
        ),
      ).toBe(true)
    })
  })

  it('compares as the relations read under compare, across comparator objects of both graphs', () => {
    const equivalent: Order.Order<number> = (a, b) => Order.Number(a, b)
    const coarse: Order.Order<number> = (a, b) => Order.Number(Math.floor(a / 3), Math.floor(b / 3))
    const orders = [Order.Number, equivalent, coarse]
    // Model: a graph built under `built` has merged equivalent values into the first one met,
    // vertices before edge endpoints (the representative rule); then both are read under `compare`.
    const read = (
      value: Relation,
      built: Order.Order<number>,
      universe: number[],
      compare: Order.Order<number>,
    ) => {
      const seen = [...value.vertices, ...value.edges.flat()]
      const rep = (x: number) =>
        findOrFail(seen, (other) => built(x, other) === 0, `no representative of ${x}`)
      const key = (x: number) =>
        findOrFail(universe, (other) => compare(x, other) === 0, `${x} not in universe`)
      return relation(
        value.vertices.map((x) => key(rep(x))),
        value.edges.map(([a, b]): [number, number] => [key(rep(a)), key(rep(b))]),
      )
    }
    const build = (value: Relation, order: Order.Order<number>) =>
      Graph.fromVerticesAndEdges(value.vertices, value.edges, order)
    property((tc) => {
      const left = tc.draw(arbitraryRelation, 'left')
      const right = tc.draw(arbitraryRelation, 'right')
      const universe = [...left.vertices, ...right.vertices]
      for (const [leftIndex, leftOrder] of orders.entries()) {
        for (const [rightIndex, rightOrder] of orders.entries()) {
          for (const [compareIndex, compare] of orders.entries()) {
            tc.note(
              `pairing: left order ${leftIndex}, right order ${rightIndex}, compare ${compareIndex}`,
            )
            const expected =
              JSON.stringify(read(left, leftOrder, universe, compare)) ===
              JSON.stringify(read(right, rightOrder, universe, compare))
            expect(Graph.equals(build(left, leftOrder), build(right, rightOrder), compare)).toBe(
              expected,
            )
          }
        }
      }
    })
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

  it('interprets nested constructors and direct algebra against an independent relation', () => {
    property((tc) => {
      const node = tc.draw(expression, 'node')
      const expected = meaning(node)
      expectQueries(evaluate(node), expected)
      expectQueries(Expr.fold(node, direct), expected)
      expectDagResult(Dag.make(evaluate(node)), expected)
    })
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

describe('lazy views and reverse', () => {
  const snapshot = (graph: Graph.DirectedGraph<number>) =>
    JSON.stringify({
      vertices: Graph.vertexList(graph),
      edges: Graph.edgeList(graph),
      successors: Graph.vertexList(graph).map((value) => Graph.successors(graph, value)),
      predecessors: Graph.vertexList(graph).map((value) => Graph.predecessors(graph, value)),
    })
  const flip = (value: Relation) =>
    relation(
      value.vertices,
      value.edges.map(([a, b]): [number, number] => [b, a]),
    )

  it('answers the same whether a graph or its reverse is queried first', () => {
    property((tc) => {
      const expected = tc.draw(arbitraryRelation, 'expected')
      const reversedFirst = tc.draw(gs.booleans(), 'reversedFirst')
      const graph = fromRelation(expected)
      const reversed = Graph.reverse(graph)
      // Snapshots are taken in the order drawn; then put back in (original, flipped) order.
      const [first, second] = (reversedFirst ? [reversed, graph] : [graph, reversed]).map(snapshot)
      const [original, flipped] = reversedFirst ? [second, first] : [first, second]
      expect(original).toBe(snapshot(fromRelation(expected)))
      expect(flipped).toBe(snapshot(fromRelation(flip(expected))))
      // Views are memoized: asking again, after both sides materialized, must not change answers.
      expect(snapshot(graph)).toBe(original)
      expect(snapshot(reversed)).toBe(flipped)
    })
  })

  it('returns frozen views before and after reverse, which shares its rows with the original', () => {
    property((tc) => {
      const expected = tc.draw(arbitraryRelation, 'expected')
      const graph = fromRelation(expected)
      const early = {
        edges: Graph.edgeList(graph),
        successors: Graph.vertexList(graph).map((value) => Graph.successors(graph, value)),
      }
      const reversed = Graph.reverse(graph)
      const late = {
        edges: Graph.edgeList(reversed),
        predecessors: Graph.vertexList(graph).map((value) => Graph.predecessors(graph, value)),
        successors: Graph.vertexList(reversed).map((value) => Graph.successors(reversed, value)),
      }
      // Documented contract: returned views are frozen, so sharing rows cannot leak mutation.
      expect(Object.isFrozen(early.edges)).toBe(true)
      expect(Object.isFrozen(late.edges)).toBe(true)
      for (const row of [...early.successors, ...late.predecessors, ...late.successors]) {
        expect(Object.isFrozen(row)).toBe(true)
      }
      for (const edge of [...early.edges, ...late.edges]) expect(Object.isFrozen(edge)).toBe(true)
      expect(late.successors).toEqual(late.predecessors)
      expect(JSON.stringify(early.edges)).toBe(JSON.stringify(expected.edges))
      expect(topology(reversed).edges).toEqual(flip(expected).edges)
    })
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

  it('constructs vertices, edges and paths through either algebra from single-use iterables', () => {
    property((tc) => {
      const values = tc.draw(gs.arrays(label, { maxSize: 20 }), 'values')
      function* once<T>(items: Iterable<T>) {
        yield* items
      }
      const pairs = Arr.zip(values, values.slice(1))
      expect(topology(Algebra.vertices(direct, once(values)))).toEqual(relation(values, []))
      expect(topology(evaluate(Expr.vertices(once(values))))).toEqual(relation(values, []))
      expect(topology(Algebra.edges(direct, once(pairs)))).toEqual(relation([], pairs))
      expect(topology(evaluate(Expr.edges(once(pairs))))).toEqual(relation([], pairs))
      expect(topology(Algebra.path(direct, once(values)))).toEqual(relation(values, pairs))
      expect(topology(evaluate(Expr.path(once(values))))).toEqual(relation(values, pairs))
    })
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

  // Mathematical laws adapted from alga Generic.hs.
  // They apply to topology; representative payloads and expression syntax may differ.
  const laws: [
    string,
    (
      x: Expr.Expr<number>,
      y: Expr.Expr<number>,
      z: Expr.Expr<number>,
    ) => [Expr.Expr<number>, Expr.Expr<number>],
  ][] = [
    ['overlay identity', (x) => [Expr.overlay(x, Expr.empty()), x]],
    ['overlay idempotence', (x) => [Expr.overlay(x, x), x]],
    ['overlay commutativity', (x, y) => [Expr.overlay(x, y), Expr.overlay(y, x)]],
    [
      'overlay associativity',
      (x, y, z) => [Expr.overlay(x, Expr.overlay(y, z)), Expr.overlay(Expr.overlay(x, y), z)],
    ],
    ['connect right identity', (x) => [Expr.connect(x, Expr.empty()), x]],
    ['connect left identity', (x) => [Expr.connect(Expr.empty(), x), x]],
    [
      'connect associativity',
      (x, y, z) => [Expr.connect(x, Expr.connect(y, z)), Expr.connect(Expr.connect(x, y), z)],
    ],
    [
      'connect left distribution',
      (x, y, z) => [
        Expr.connect(x, Expr.overlay(y, z)),
        Expr.overlay(Expr.connect(x, y), Expr.connect(x, z)),
      ],
    ],
    [
      'connect right distribution',
      (x, y, z) => [
        Expr.connect(Expr.overlay(x, y), z),
        Expr.overlay(Expr.connect(x, z), Expr.connect(y, z)),
      ],
    ],
    [
      'connect decomposition',
      (x, y, z) => [
        Expr.connect(x, Expr.connect(y, z)),
        Expr.overlay(Expr.connect(x, y), Expr.overlay(Expr.connect(x, z), Expr.connect(y, z))),
      ],
    ],
  ]
  it.each(laws)('%s on generated expressions', (_, law) => {
    property((tc) => {
      const x = tc.draw(expression, 'x')
      const y = tc.draw(expression, 'y')
      const z = tc.draw(expression, 'z')
      const [left, right] = law(x, y, z)
      expect(topology(evaluate(left))).toEqual(topology(evaluate(right)))
    })
  })
})

// Properties above use numeric identity; these rerun interpretation and validation under
// coarser identities (several labels per vertex) and a reversed vertex order.
describe.each([
  { name: 'residues mod 3', key: (value: number) => ((value % 3) + 3) % 3 },
  { name: 'absolute values', key: Math.abs },
  // Subtracting from 4 reverses the order without producing -0, which the Set-based model would lose.
  { name: 'descending order', key: (value: number) => 4 - value },
])('generated graphs whose identity is $name', ({ key }) => {
  const order = Order.mapInput(Order.Number, key)

  it('evaluate and fluent composition match the keyed relation and retain first occurrences', () => {
    property((tc) => {
      const node = tc.draw(expression, 'node')
      const expected = mappedRelation(meaning(node), key)
      const first = representatives(occurrences(node), key)
      const evaluated = Graph.evaluate(node, order)
      for (const graph of [evaluated, Expr.fold(node, directAlgebra(order))]) {
        expect(topology(graph, key)).toEqual(expected)
        for (const value of Graph.vertexList(graph)) expect(value).toBe(first.get(key(value)))
        // Any label with the right key reaches the vertex, not only its representative.
        for (const query of labels) {
          expect(Graph.hasVertex(graph, query)).toBe(expected.vertices.includes(key(query)))
          expect(Graph.successors(graph, query).map(key)).toEqual(
            expected.edges.filter(([source]) => source === key(query)).map(([, target]) => target),
          )
          expect(Graph.predecessors(graph, query).map(key)).toEqual(
            expected.edges.filter(([, target]) => target === key(query)).map(([source]) => source),
          )
        }
      }
      expectDagResult(Dag.make(evaluated), expected, key)
    })
  })

  it('induces and reverses against the keyed relation', () => {
    property((tc) => {
      const node = tc.draw(expression, 'node')
      const keep = drawFunction(tc, gs.booleans(), 'keep')
      const expected = mappedRelation(meaning(node), key)
      const graph = Graph.evaluate(node, order)
      // The predicate sees representatives, so the model decides by the first occurrence.
      const kept = new Set(
        [...representatives(occurrences(node), key)]
          .filter(([, value]) => keep(value))
          .map(([keyValue]) => keyValue),
      )
      expect(topology(Graph.induce(graph, keep), key)).toEqual(
        relation(
          expected.vertices.filter((value) => kept.has(value)),
          expected.edges.filter(([a, b]) => kept.has(a) && kept.has(b)),
        ),
      )
      expect(topology(Graph.reverse(graph), key)).toEqual(
        relation(
          expected.vertices,
          expected.edges.map(([a, b]) => [b, a]),
        ),
      )
    })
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
