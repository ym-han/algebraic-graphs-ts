import { Effect, Order, Result } from 'effect'
import * as hegel from '@hegeldev/hegel'
import * as gs from '@hegeldev/hegel/generators'
import { describe, expect, it } from 'vitest'
import * as Algebra from './algebra.js'
import * as Expr from './expression.js'
import * as Graph from './directed-graph.js'
import * as Dag from './dag.js'

const directAlgebra = <A>(order: Order.Order<A>): Algebra.Algebra<A, Graph.DirectedGraph<A>> => ({
  empty: () => Graph.empty(order),
  vertex: Graph.vertex(order),
  overlay: (left, right) => left.overlay(right),
  connect: (left, right) => left.connect(right),
})
const direct = directAlgebra(Order.Number)

// Hegel prints a shrunk failure's draws, saves it under .hegel/ and replays it first on the
// next local run; CI runs are derandomized.
const settings = { testCases: 200 }
const property = (body: (tc: hegel.TestCase) => void) => hegel.test(body, settings)
const propertyAsync = (body: (tc: hegel.TestCase) => Promise<void>) =>
  hegel.testAsync(body, settings)

/** A random function, drawing each argument's result on its first call. */
function drawFunction<A, B>(
  tc: hegel.TestCase,
  results: gs.PrintableGenerator<B>,
  name: string,
): (value: A) => B {
  const table = new Map<A, B>()
  return (value) => {
    if (!table.has(value)) {
      const result = tc.drawSilent(results)
      tc.note(`${name}(${JSON.stringify(value)}) = ${JSON.stringify(result)}`)
      table.set(value, result)
    }
    return table.get(value)!
  }
}

const labels = Array.from({ length: 9 }, (_, index) => index - 4)
const label = gs.sampledFrom(labels)

const expressions = (maxDepth: number) =>
  gs.recursive<Expr.Expr<number>>(
    gs.oneOf<Expr.Expr<number>>(
      gs.just(Expr.empty<number>()).printWith((_, printer) => printer.text('empty()')),
      label.map(Expr.vertex).printAsCall('vertex'),
    ),
    (children) =>
      gs.oneOf<Expr.Expr<number>>(
        gs
          .tuples(children, children)
          .map(([left, right]) => Expr.overlay(left, right))
          .printAsCall('overlay'),
        gs
          .tuples(children, children)
          .map(([left, right]) => Expr.connect(left, right))
          .printAsCall('connect'),
      ),
    { maxDepth },
  )
const expression = expressions(4)

type Relation = { vertices: number[]; edges: [number, number][] }

// Independent finite-set model: no production folds, graph equality or adjacency helpers.
function relation(
  vertices: readonly number[],
  edges: ReadonlyArray<readonly [number, number]>,
): Relation {
  return {
    vertices: [...new Set([...vertices, ...edges.flat()])].sort((a, b) => a - b),
    edges: edges
      .filter(([a, b], index) => edges.findIndex(([x, y]) => a === x && b === y) === index)
      .map(([a, b]): [number, number] => [a, b])
      .sort(([a, b], [x, y]) => a - x || b - y),
  }
}

function meaning(
  node: Expr.Expr<number>,
  substitute = (value: number): Expr.Expr<number> => Expr.vertex(value),
): Relation {
  function visit(current: Expr.Expr<number>, replace: boolean): Relation {
    switch (current._tag) {
      case 'Empty':
        return relation([], [])
      case 'Vertex':
        return replace ? visit(substitute(current.value), false) : relation([current.value], [])
      case 'Overlay': {
        const left = visit(current.left, replace)
        const right = visit(current.right, replace)
        return relation([...left.vertices, ...right.vertices], [...left.edges, ...right.edges])
      }
      case 'Connect': {
        const left = visit(current.from, replace)
        const right = visit(current.to, replace)
        return relation(
          [...left.vertices, ...right.vertices],
          [
            ...left.edges,
            ...right.edges,
            ...left.vertices.flatMap((source) =>
              right.vertices.map((target): [number, number] => [source, target]),
            ),
          ],
        )
      }
    }
  }
  return visit(node, true)
}
// Vertex occurrences in left-to-right syntax order, which decides representatives.
function occurrences<A>(node: Expr.Expr<A>): A[] {
  switch (node._tag) {
    case 'Empty':
      return []
    case 'Vertex':
      return [node.value]
    case 'Overlay':
      return [...occurrences(node.left), ...occurrences(node.right)]
    case 'Connect':
      return [...occurrences(node.from), ...occurrences(node.to)]
  }
}

// The model's representative for each key: the first value in encounter order.
function representatives<A, K>(values: Iterable<A>, key: (value: A) => K): Map<K, A> {
  const first = new Map<K, A>()
  for (const value of values) if (!first.has(key(value))) first.set(key(value), value)
  return first
}

// Each occurrence is a distinct object, so representatives are checked by reference;
// `occurrence` only makes shrunk counterexamples readable.
type Tagged = { id: number; occurrence: number }
const byId = Order.mapInput(Order.Number, (value: { id: number }) => value.id)

function expectRepresentatives(values: Iterable<Tagged>, first: Map<number, Tagged>) {
  for (const value of values) expect(value).toBe(first.get(value.id))
}

// A merged target vertex is the image of the first source vertex in comparator order.
function expectFirstSources(
  targets: Iterable<{ id: number; source: Tagged }>,
  sources: readonly Tagged[],
  f: (id: number) => number,
) {
  const first = representatives(sources, ({ id }) => f(id))
  for (const target of targets) expect(target.source).toBe(first.get(target.id))
}

// Run an operation with a recording callback that must see each vertex once, in comparator order.
function expectCallsInOrder<B, R>(
  vertices: readonly Tagged[],
  callback: (value: Tagged) => B,
  run: (callback: (value: Tagged) => B) => R,
): R {
  const calls: Tagged[] = []
  const result = run((value) => {
    calls.push(value)
    return callback(value)
  })
  expect(calls).toHaveLength(vertices.length)
  calls.forEach((value, index) => expect(value).toBe(vertices[index]))
  return result
}

// Under a keyed identity, the model works on keys: labels with equal keys denote one vertex.
const identity = (value: number) => value
const topology = (graph: Graph.DirectedGraph<number>, key = identity) => ({
  vertices: Graph.vertexList(graph).map(key),
  edges: Graph.edgeList(graph).map(([source, target]) => [key(source), key(target)]),
})
const evaluate = (node: Expr.Expr<number>) => Graph.evaluate(node, Order.Number)
const mappedRelation = (graph: Relation, f: (value: number) => number) =>
  relation(
    graph.vertices.map((value) => f(value)),
    graph.edges.map(([source, target]) => [f(source), f(target)]),
  )

function expectQueries(graph: Graph.DirectedGraph<number>, expected: Relation) {
  expect(topology(graph)).toEqual(expected)
  for (const value of [...expected.vertices, 100]) {
    expect(Graph.hasVertex(graph, value)).toBe(expected.vertices.includes(value))
    expect(Graph.successors(graph, value)).toEqual(
      expected.edges.filter(([source]) => source === value).map(([, target]) => target),
    )
    expect(Graph.predecessors(graph, value)).toEqual(
      expected.edges.filter(([, target]) => target === value).map(([source]) => source),
    )
    for (const target of [...expected.vertices, 100]) {
      expect(Graph.hasEdge(graph, value, target)).toBe(
        expected.edges.some(([a, b]) => a === value && b === target),
      )
    }
  }
}

// Reachability closure, independent of the library's DFS and the existing permutation oracle.
function isAcyclic(graph: Relation): boolean {
  const reach = graph.vertices.map((source) =>
    graph.vertices.map((target) => graph.edges.some(([a, b]) => a === source && b === target)),
  )
  for (let via = 0; via < reach.length; via++) {
    for (let source = 0; source < reach.length; source++) {
      for (let target = 0; target < reach.length; target++) {
        reach[source]![target] ||= reach[source]![via]! && reach[via]![target]!
      }
    }
  }
  return reach.every((row, index) => !row[index])
}

/** Repeatedly place the smallest vertex whose predecessors are all placed. */
function smallestOrder({ vertices, edges }: Relation): number[] {
  const placed: number[] = []
  const unplaced = [...vertices]
  while (unplaced.length > 0) {
    const index = unplaced.findIndex((value) =>
      edges.every(([source, target]) => target !== value || placed.includes(source)),
    )
    placed.push(...unplaced.splice(index, 1))
  }
  return placed
}

function expectDagResult(
  result: Result.Result<Dag.Dag<number>, Dag.CycleDetected<number>>,
  expected: Relation,
  key = identity,
) {
  expect(Result.isSuccess(result)).toBe(isAcyclic(expected))
  if (Result.isSuccess(result)) {
    expect(topology(Dag.toDirected(result.success), key)).toEqual(expected)
    expect(Dag.topologicalOrder(result.success).map(key)).toEqual(smallestOrder(expected))
    expect(Dag.sources(result.success).map(key)).toEqual(
      expected.vertices.filter((value) => !expected.edges.some(([, target]) => target === value)),
    )
    expect(Dag.sinks(result.success).map(key)).toEqual(
      expected.vertices.filter((value) => !expected.edges.some(([source]) => source === value)),
    )
  } else {
    expect(result.failure._tag).toBe('CycleDetected')
    // A simple cycle, closed by its last-to-first edge, starting at its smallest vertex
    const cycle = result.failure.cycle.map(key)
    expect(new Set(cycle).size).toBe(cycle.length)
    expect(cycle[0]).toBe(Math.min(...cycle))
    for (const [index, source] of cycle.entries()) {
      const target = cycle[(index + 1) % cycle.length]
      expect(expected.edges.some(([a, b]) => a === source && b === target)).toBe(true)
    }
  }
}
const node = gs.integers({ minValue: 0, maxValue: 8 })
const arbitraryRelation = gs
  .tuples(gs.arrays(node, { maxSize: 12 }), gs.arrays(gs.tuples(node, node), { maxSize: 28 }))
  .map(([vertices, edges]) => relation(vertices, edges))

// Arbitrary label order prevents accidentally assuming numeric order is topological.
// Ranking endpoints constructs only DAGs; no rejection sampling is needed.
const rank = gs.integers({ minValue: 0, maxValue: 15 })
const acyclicRelation = gs
  .tuples(
    gs.arrays(gs.integers({ minValue: -30, maxValue: 30 }), { maxSize: 16, unique: true }),
    gs.arrays(gs.tuples(rank, rank), { maxSize: 40 }),
  )
  .map(([vertices, pairs]) =>
    relation(
      vertices,
      pairs
        .filter(() => vertices.length > 0)
        .map(([a, b]) => [a % vertices.length, b % vertices.length] as const)
        .filter(([a, b]) => a !== b)
        .map(([a, b]): [number, number] => [vertices[Math.min(a, b)]!, vertices[Math.max(a, b)]!]),
    ),
  )
const fromRelation = (value: Relation) =>
  Graph.fromVerticesAndEdges(value.vertices, value.edges, Order.Number)

describe('generated algebraic graph semantics', () => {
  it('interprets nested constructors and direct algebra against an independent relation', () => {
    property((tc) => {
      const node = tc.draw(expression, 'node')
      const expected = meaning(node)
      expectQueries(evaluate(node), expected)
      expectQueries(Expr.fold(node, direct), expected)
      expectDagResult(Dag.make(evaluate(node)), expected)
    })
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

  it('constructs vertices, edges and paths through either algebra from single-use iterables', () => {
    property((tc) => {
      const values = tc.draw(gs.arrays(label, { maxSize: 20 }), 'values')
      function* once<T>(items: Iterable<T>) {
        yield* items
      }
      const pairs = values
        .slice(1)
        .map((target, index): [number, number] => [values[index]!, target])
      expect(topology(Algebra.vertices(direct, once(values)))).toEqual(relation(values, []))
      expect(topology(evaluate(Expr.vertices(once(values))))).toEqual(relation(values, []))
      expect(topology(Algebra.edges(direct, once(pairs)))).toEqual(relation([], pairs))
      expect(topology(evaluate(Expr.edges(once(pairs))))).toEqual(relation([], pairs))
      expect(topology(Algebra.path(direct, once(values)))).toEqual(relation(values, pairs))
      expect(topology(evaluate(Expr.path(once(values))))).toEqual(relation(values, pairs))
    })
  })

  it('maps and substitutes arbitrary expressions, including disappearing and merging vertices', () => {
    property((tc) => {
      const node = tc.draw(expression, 'node')
      const f = drawFunction(tc, label, 'f')
      const substitute = drawFunction(tc, expressions(2), 'substitute')
      expect(topology(evaluate(Expr.map(node, f)))).toEqual(mappedRelation(meaning(node), f))
      expect(topology(evaluate(Expr.flatMap(node, substitute)))).toEqual(meaning(node, substitute))
      expect(topology(evaluate(Expr.flatMap(node, Expr.vertex)))).toEqual(meaning(node))
      expect(topology(evaluate(Expr.flatMap(node, () => Expr.empty())))).toEqual(relation([], []))
    })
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
            [...left.vertices].reverse(),
            [...left.edges].reverse(),
            Order.Number,
          ),
          Order.Number,
        ),
      ).toBe(true)
    })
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
      const expected = relation(
        ids,
        ids.slice(1).map((id, index) => [ids[index]!, id]),
      )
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

describe('generated DAG validation and transformations', () => {
  it('accepts exactly acyclic relations and otherwise returns an actual cycle', () => {
    property((tc) => {
      const expected = tc.draw(arbitraryRelation, 'expected')
      expectDagResult(Dag.make(fromRelation(expected)), expected)
    })
  })

  it('validates arbitrary DAGs and preserves their proofs under reversal and deletion', () => {
    property((tc) => {
      const expected = tc.draw(acyclicRelation, 'expected')
      const keep = drawFunction(tc, gs.booleans(), 'keep')
      const result = Dag.make(fromRelation(expected))
      expectDagResult(result, expected)
      const dag = Result.getOrThrow(result)
      expectDagResult(
        Result.succeed(Dag.reverse(dag)),
        relation(
          expected.vertices,
          expected.edges.map(([a, b]) => [b, a]),
        ),
      )
      expectDagResult(
        Result.succeed(Dag.induce(dag, keep)),
        relation(
          expected.vertices.filter((value) => keep(value)),
          expected.edges.filter(([a, b]) => keep(a) && keep(b)),
        ),
      )
      expect(topology(Dag.toDirected(dag))).toEqual(expected)
    })
  })

  it('rechecks mapped identities without dropping loops or longer cycles', () => {
    property((tc) => {
      const expected = tc.draw(acyclicRelation, 'expected')
      const f = drawFunction(tc, label, 'f')
      const dag = Result.getOrThrow(Dag.make(fromRelation(expected)))
      expectDagResult(Dag.mapVertices(dag, f, Order.Number), mappedRelation(expected, f))
    })
  })

  it('effectful mapping visits each semantic vertex once and validates the mapped relation', async () => {
    await propertyAsync(async (tc) => {
      const expected = tc.draw(acyclicRelation, 'expected')
      const f = drawFunction(tc, label, 'f')
      const dag = Result.getOrThrow(Dag.make(fromRelation(expected)))
      const seen: number[] = []
      const program = Dag.mapVerticesEffect(
        dag,
        (value) =>
          Effect.sync(() => {
            seen.push(value)
            return f(value)
          }),
        Order.Number,
      )
      expect(seen).toEqual([])
      const result = await Effect.runPromise(Effect.result(program))
      expect(seen).toEqual(expected.vertices)
      expectDagResult(result, mappedRelation(expected, f))
    })
  })
  it('keeps first representatives and calls back once per vertex in comparator order', () => {
    property((tc) => {
      const expected = tc.draw(acyclicRelation, 'expected')
      const keep = drawFunction(tc, gs.booleans(), 'keep')
      const f = drawFunction(tc, label, 'f')
      let occurrence = 0
      const tag = (id: number): Tagged => ({ id, occurrence: occurrence++ })
      // Two explicit objects per vertex and fresh edge endpoints: the first explicit one wins.
      const explicit = expected.vertices.flatMap((id) => [tag(id), tag(id)])
      const first = representatives(explicit, ({ id }) => id)
      const graph = Graph.fromVerticesAndEdges(
        explicit,
        expected.edges.map(([source, target]) => [tag(source), tag(target)] as const),
        byId,
      )
      const dag = Result.getOrThrow(Dag.make(graph))
      const vertices = Graph.vertexList(graph)
      const induced = expectCallsInOrder(
        vertices,
        ({ id }) => keep(id),
        (callback) => Dag.induce(dag, callback),
      )
      for (const derived of [dag, induced, Dag.reverse(dag)]) {
        const directed = Dag.toDirected(derived)
        expectRepresentatives(
          [
            ...Graph.vertexList(directed),
            ...Graph.edgeList(directed).flat(),
            ...Dag.topologicalOrder(derived),
          ],
          first,
        )
      }
      const mapped = expectCallsInOrder(
        vertices,
        (source) => ({ id: f(source.id), source }),
        (callback) => Dag.mapVertices(dag, callback, byId),
      )
      // Merging can create a cycle; its witness holds representatives too.
      expectFirstSources(
        Result.isSuccess(mapped) ? Dag.topologicalOrder(mapped.success) : mapped.failure.cycle,
        vertices,
        f,
      )
    })
  })
})
