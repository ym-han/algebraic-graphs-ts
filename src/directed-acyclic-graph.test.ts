import { Array as Arr, Deferred, Effect, Exit, Fiber, Order, Result } from 'effect'
import * as gs from '@hegeldev/hegel/generators'
import { describe, expect, it } from 'vitest'
import * as Dag from './directed-acyclic-graph.js'
import * as Expr from './expression.js'
import * as Graph from './directed-graph.js'
import {
  type Tagged,
  byId,
  expectCallsInOrder,
  expectDagResult,
  expectFirstSources,
  expectRepresentatives,
  expectTopologicalSortResult,
  fromRelation,
  mappedRelation,
  relation,
  representatives,
  topology,
} from './test-support/model.js'
import {
  acyclicRelation,
  arbitraryRelation,
  drawFunction,
  label,
  property,
  propertyAsync,
} from './test-support/generators.js'

/** `topologicalOrder` returns the smallest topological order under the graph's comparator. */
function expectTopological<A>(dag: Dag.DirectedAcyclicGraph<A>) {
  const graph = Dag.toDirected(dag)
  const compare = Graph.order(graph)
  const placed: A[] = []
  const unplaced = [...Graph.vertexList(graph)]
  while (unplaced.length > 0) {
    const index = unplaced.findIndex((value) =>
      Graph.predecessors(graph, value).every((source) =>
        placed.some((done) => compare(done, source) === 0),
      ),
    )
    expect(index).toBeGreaterThanOrEqual(0)
    placed.push(...unplaced.splice(index, 1))
  }
  expect(Dag.topologicalOrder(dag)).toEqual(placed)
}

/** A simple cycle of graph edges, closed by the last-to-first edge, from its smallest vertex. */
function expectCycle<A>(graph: Graph.DirectedGraph<A>, failure: Dag.CycleDetected<A>) {
  expect(failure._tag).toBe('CycleDetected')
  const { cycle } = failure
  const compare = Graph.order(graph)
  // Each vertex's successor on the cycle; the last one wraps to the first
  const nexts = [...cycle.slice(1), cycle[0]]
  for (const [index, [value, next]] of Arr.zip(cycle, nexts).entries()) {
    expect(Graph.hasEdge(graph, value, next)).toBe(true)
    expect(compare(cycle[0], value)).toBeLessThanOrEqual(index === 0 ? 0 : -1)
  }
  const sorted = cycle.toSorted(compare)
  for (const [smaller, larger] of Arr.zip(sorted, sorted.slice(1))) {
    expect(compare(smaller, larger)).toBeLessThan(0)
  }
}

const makeDag = (expression: Expr.Expr<number>) =>
  Result.getOrThrow(Dag.make(Graph.evaluate(expression, Order.Number)))

describe('DAG validation', () => {
  it('makes a DAG from fluent topology and rejects cycles introduced by later composition', () => {
    const vertex = Graph.vertex(Order.String)
    const path = vertex('a')
      .connect(vertex('b'))
      .overlay(vertex('b').connect(vertex('c')))
    const dag = Result.getOrThrow(Dag.make(path))
    expectTopological(dag)
    expect(Graph.edgeList(Dag.toDirected(dag))).toEqual([
      ['a', 'b'],
      ['b', 'c'],
    ])
    const cyclic = path.overlay(vertex('c').connect(vertex('a')))
    const result = Dag.make(cyclic)
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expectCycle(cyclic, result.failure)
    expectTopological(dag)
  })

  it('validates every relation on three vertices against a permutation oracle', () => {
    const pairs: [number, number][] = []
    for (let source = 0; source < 3; source++) {
      for (let target = 0; target < 3; target++) pairs.push([source, target])
    }
    // A topological permutation exists iff the graph is acyclic; independent of DFS/Kahn.
    const permutations = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]
    for (let mask = 0; mask < 512; mask++) {
      const edges = pairs.filter((_, index) => (mask & (1 << index)) !== 0)
      const graph = Graph.fromVerticesAndEdges([0, 1, 2], edges, Order.Number)
      const acyclic = permutations.some((order) =>
        edges.every(([source, target]) => order.indexOf(source) < order.indexOf(target)),
      )
      const result = Dag.make(graph)
      expect(Result.isSuccess(result), `edge mask ${mask}`).toBe(acyclic)
      if (Result.isSuccess(result)) {
        expect(Graph.edgeList(Dag.toDirected(result.success))).toEqual(edges)
        expectTopological(result.success)
      } else expectCycle(graph, result.failure)
    }
  })

  it('accepts exactly acyclic relations and otherwise returns an actual cycle', () => {
    property((tc) => {
      const expected = tc.draw(arbitraryRelation, 'expected')
      expectDagResult(Dag.make(fromRelation(expected)), expected)
    })
  })

  it('topologicalSort succeeds exactly on acyclic graphs with the smallest order, else a simple cycle', () => {
    property((tc) => {
      const expected = tc.draw(arbitraryRelation, 'expected')
      expectTopologicalSortResult(Dag.topologicalSort(fromRelation(expected)), expected)
    })
  })

  it('handles empty graphs, isolated vertices and multiple terminals', () => {
    expect(Dag.topologicalOrder(Dag.empty(Order.Number))).toEqual([])
    expect(Dag.sources(Dag.empty(Order.Number))).toEqual([])
    expect(Dag.sinks(Dag.empty(Order.Number))).toEqual([])
    const single = Dag.vertex(Order.Number)(7)
    expect(Dag.sources(single)).toEqual([7])
    expect(Dag.sinks(single)).toEqual([7])
    const graph = makeDag(
      Expr.overlay(
        Expr.edges([
          [1, 3],
          [2, 3],
          [2, 4],
        ]),
        Expr.vertex(5),
      ),
    )
    expectTopological(graph)
    expect(Dag.sources(graph)).toEqual([1, 2, 5])
    expect(Dag.sinks(graph)).toEqual([3, 4, 5])
  })

  it('preserves acyclicity and exact topology under induce and reverse', () => {
    const dag = makeDag(Expr.overlay(Expr.path([1, 2, 3]), Expr.vertex(4)))
    const induced = Dag.induce(dag, (value) => value !== 2)
    expect(Graph.vertexList(Dag.toDirected(induced))).toEqual([1, 3, 4])
    expect(Graph.edgeList(Dag.toDirected(induced))).toEqual([])
    expectTopological(induced)
    const reversed = Dag.reverse(dag)
    expect(Graph.edgeList(Dag.toDirected(reversed))).toEqual([
      [2, 1],
      [3, 2],
    ])
    expectTopological(reversed)
    expect(Graph.edgeList(Dag.toDirected(dag))).toEqual([
      [1, 2],
      [2, 3],
    ])
    const order = Dag.topologicalOrder(dag)
    try {
      ;(order as number[]).reverse()
    } catch {
      /* Frozen views may reject mutation. */
    }
    expectTopological(dag)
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

  it('checks cycles created by merging non-adjacent vertices and by target identity', () => {
    const dag = makeDag(Expr.path([1, 2, 3]))
    const mapped = Dag.mapVertices(dag, (value) => (value === 3 ? 1 : value), Order.Number)
    expect(Result.isFailure(mapped)).toBe(true)
    if (Result.isFailure(mapped))
      expectCycle(
        Graph.mapVertices(Dag.toDirected(dag), (value) => (value === 3 ? 1 : value), Order.Number),
        mapped.failure,
      )
    const targetOrder: Order.Order<number> = () => 0
    const collapsed = Dag.mapVertices(dag, (value) => value, targetOrder)
    expect(Result.isFailure(collapsed)).toBe(true)
    if (Result.isFailure(collapsed)) expect(collapsed.failure.cycle).toEqual([1])
    expectTopological(Result.getOrThrow(Dag.mapVertices(dag, (value) => -value, Order.Number)))
  })

  it('rechecks mapped identities without dropping loops or longer cycles', () => {
    property((tc) => {
      const expected = tc.draw(acyclicRelation, 'expected')
      const f = drawFunction(tc, label, 'f')
      const dag = Result.getOrThrow(Dag.make(fromRelation(expected)))
      expectDagResult(Dag.mapVertices(dag, f, Order.Number), mappedRelation(expected, f))
    })
  })

  it('respects comparator distinctions that JavaScript Map would collapse', async () => {
    const signedZero: Order.Order<number> = (left, right) =>
      Object.is(left, right)
        ? 0
        : Object.is(left, -0)
          ? -1
          : Object.is(right, -0)
            ? 1
            : Order.Number(left, right)
    const dag = Result.getOrThrow(Dag.make(Graph.evaluate(Expr.edge(-0, +0), signedZero)))
    expectTopological(dag)
    const mapped = await Effect.runPromise(
      Dag.mapVerticesEffect(
        dag,
        (value) => Effect.succeed(Object.is(value, -0) ? 'minus' : 'plus'),
        Order.String,
      ),
    )
    expect(Graph.edgeList(Dag.toDirected(mapped))).toEqual([['minus', 'plus']])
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

// Evaluation, validation, ordering and expression round trips must not depend on the JS call stack.
describe('deep constructions', () => {
  const size = 50_000
  const values = Array.from({ length: size }, (_, index) => index)

  it('evaluates, validates and round-trips a long path', () => {
    const graph = Graph.evaluate(Expr.path(values), Order.Number)
    expect(Graph.edgeList(graph)).toHaveLength(size - 1)
    // A path has exactly one topological order.
    expect(Dag.topologicalOrder(Result.getOrThrow(Dag.make(graph)))).toEqual(values)
    const roundTrip = Graph.evaluate(Graph.toExpression(graph), Order.Number)
    expect(Graph.equals(roundTrip, graph, Order.Number)).toBe(true)
  })

  it('evaluates right-nested syntax and reports a cycle through every vertex', () => {
    let expression = Expr.edge(size - 1, 0)
    for (let value = size - 2; value >= 0; value--) {
      expression = Expr.overlay(Expr.edge(value, value + 1), Expr.connect(Expr.empty(), expression))
    }
    const graph = Graph.evaluate(expression, Order.Number)
    const result = Dag.make(graph)
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure.cycle).toHaveLength(size)
      expectCycle(graph, result.failure)
    }
  })
})

describe('Effect vertex mapping', () => {
  it('is lazy, sequential, repeatable and maps each semantic vertex once', async () => {
    const dag = makeDag(Expr.overlay(Expr.edge(3, 1), Expr.edge(3, 2)))
    const trace: string[] = []
    const program = Dag.mapVerticesEffect(
      dag,
      (value) => {
        trace.push(`call ${value}`)
        return Effect.promise(async () => {
          trace.push(`start ${value}`)
          await Promise.resolve()
          trace.push(`end ${value}`)
          return value * 10
        })
      },
      Order.Number,
    )
    expect(trace).toEqual([])
    const result = await Effect.runPromise(program)
    const expected = [1, 2, 3].flatMap((value) => [
      `call ${value}`,
      `start ${value}`,
      `end ${value}`,
    ])
    expect(trace).toEqual(expected)
    expect(Graph.edgeList(Dag.toDirected(result))).toEqual([
      [30, 10],
      [30, 20],
    ])
    expectTopological(result)
    await Effect.runPromise(program)
    expect(trace).toEqual([...expected, ...expected])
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

  it('preserves callback failures and stops before later effects', async () => {
    const failure = { _tag: 'LookupFailed' as const }
    const visited: number[] = []
    const result = await Effect.runPromise(
      Effect.result(
        Dag.mapVerticesEffect(
          makeDag(Expr.path([1, 2, 3])),
          (value) =>
            Effect.suspend(() => {
              visited.push(value)
              return value === 2 ? Effect.fail(failure) : Effect.succeed(value)
            }),
          Order.Number,
        ),
      ),
    )
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure).toBe(failure)
    expect(visited).toEqual([1, 2])
  })

  it('reports mapped cycles through the Effect error channel', async () => {
    const dag = makeDag(Expr.path([1, 2, 3]))
    const result = await Effect.runPromise(
      Effect.result(
        Dag.mapVerticesEffect(
          dag,
          (value) => Effect.succeed(value === 3 ? 1 : value),
          Order.Number,
        ),
      ),
    )
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result))
      expectCycle(
        Graph.fromVerticesAndEdges(
          [1, 2],
          [
            [1, 2],
            [2, 1],
          ],
          Order.Number,
        ),
        result.failure,
      )
  })

  it('finishes each asynchronous callback before starting the next', async () => {
    // Earlier vertices sleep longer, so overlapping callbacks would finish out of order.
    const trace: string[] = []
    const result = await Effect.runPromise(
      Dag.mapVerticesEffect(
        makeDag(Expr.path([1, 2, 3])),
        (value) =>
          Effect.gen(function* () {
            trace.push(`start ${value}`)
            yield* Effect.sleep((4 - value) * 5)
            trace.push(`end ${value}`)
            return value * 10
          }),
        Order.Number,
      ),
    )
    expect(trace).toEqual(['start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3'])
    expect(Graph.edgeList(Dag.toDirected(result))).toEqual([
      [10, 20],
      [20, 30],
    ])
  })

  it('stops at interruption without starting later callbacks', async () => {
    const started: number[] = []
    const interrupted: number[] = []
    const exit = await Effect.runPromise(
      Effect.gen(function* () {
        const reached = yield* Deferred.make<void>()
        const fiber = yield* Effect.forkChild(
          Dag.mapVerticesEffect(
            makeDag(Expr.path([1, 2, 3])),
            (value) =>
              Effect.suspend(() => {
                started.push(value)
                if (value !== 2) return Effect.succeed(value)
                return Deferred.succeed(reached, undefined).pipe(
                  Effect.andThen(Effect.never),
                  Effect.onInterrupt(() => Effect.sync(() => interrupted.push(value))),
                )
              }),
            Order.Number,
          ),
        )
        yield* Deferred.await(reached)
        yield* Fiber.interrupt(fiber)
        return yield* Fiber.await(fiber)
      }),
    )
    expect(Exit.hasInterrupts(exit)).toBe(true)
    expect(started).toEqual([1, 2])
    expect(interrupted).toEqual([2])
  })

  it('reports a callback failure even when earlier results already form a cycle', async () => {
    // Mapping 2 onto 1 turns the edge 1 -> 2 into a self-loop, but validation never runs.
    const failure = { _tag: 'LookupFailed' as const }
    const result = await Effect.runPromise(
      Effect.result(
        Dag.mapVerticesEffect(
          makeDag(Expr.path([1, 2, 3])),
          (value) => (value === 3 ? Effect.fail(failure) : Effect.succeed(value === 2 ? 1 : value)),
          Order.Number,
        ),
      ),
    )
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) expect(result.failure).toBe(failure)
  })

  it('does not invoke the callback for an empty graph', async () => {
    const result = await Effect.runPromise(
      Dag.mapVerticesEffect(
        Dag.empty(Order.Number),
        () => {
          throw new Error('unexpected callback')
        },
        Order.String,
      ),
    )
    expect(Graph.vertexList(Dag.toDirected(result))).toEqual([])
  })
})

// Never called: only type-checked, so each `@ts-expect-error` line must fail to compile.
function checkOpaqueTypes(
  narrow: Dag.DirectedAcyclicGraph<'a'>,
  directed: Graph.DirectedGraph<'a'>,
) {
  // @ts-expect-error A DAG cannot widen its captured comparison domain.
  const widened: Dag.DirectedAcyclicGraph<string> = narrow
  // @ts-expect-error Directed topology cannot widen its captured comparison domain.
  const widenedDirected: Graph.DirectedGraph<string> = directed
  // @ts-expect-error Only checked constructors can establish the DAG invariant.
  const forged: Dag.DirectedAcyclicGraph<number> = {}
  // @ts-expect-error Only constructors can establish directed topology invariants.
  const forgedDirected: Graph.DirectedGraph<number> = {}
  return [widened, widenedDirected, forged, forgedDirected]
}
void checkOpaqueTypes
