/**
 * Times and sizes library operations on synthetic graphs. Each run is an Effect span; a
 * recording tracer collects them and the report summarises per operation and size.
 * Usage: node --expose-gc bench.js [scale]   (scale multiplies every size; default 1)
 */
import process from 'node:process'
import { Array as Arr, Effect, Order, Result, Tracer } from 'effect'
import { DirectedAcyclicGraph, DirectedGraph, Expr } from '../../src/index.js'

// #######################################
// INSTRUMENTATION
// #######################################

// ##############################
// Recording tracer
// ##############################

const spans: Tracer.NativeSpan[] = []
const recording = Tracer.make({
  span(options) {
    const span = new Tracer.NativeSpan(options)
    spans.push(span)
    return span
  },
})

// ##############################
// Measured runs
// ##############################

const { gc } = globalThis as { gc?: () => void }
if (gc === undefined) throw new Error('run with node --expose-gc')

/**
 * One span per run, timing only `run`. `heap.retained` is the live heap the result adds after
 * a full collection, so it measures the result's size, not the garbage made while building it.
 */
const measure = <A>(operation: string, workload: string, n: number, run: () => A) =>
  Effect.gen(function* () {
    gc()
    const before = process.memoryUsage().heapUsed
    // Assigned outside the span, which would otherwise retain every result as its exit.
    let result!: A
    const span = yield* Effect.gen(function* () {
      result = run()
      return yield* Effect.currentSpan
    }).pipe(Effect.withSpan(operation, { attributes: { workload, n } }))
    gc()
    span.attribute('heap.retained', process.memoryUsage().heapUsed - before)
    return result
  })

// #######################################
// WORKLOADS
// #######################################

// ##############################
// Inputs
// ##############################

const range = (n: number) => Array.from({ length: n }, (_, index) => index)

// Deterministic, so runs are comparable across changes.
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

/** `degree * n` edges from lower to higher labels, so the graph is acyclic. */
function sparseEdges(n: number, degree: number): [number, number][] {
  const next = random(n)
  return range(degree * n).map(() => {
    const a = Math.floor(next() * n)
    const b = Math.floor(next() * n)
    return a < b ? [a, b] : [b, a + 1 === n ? a : a + 1]
  })
}

/** A balanced tree of `connect`s over `n` vertices: about n²/4 edges in log n levels. */
function balancedConnect(values: readonly number[]): Expr.Expr<number> {
  const [first, ...rest] = values
  if (first === undefined) return Expr.empty()
  if (rest.length === 0) return Expr.vertex(first)
  const middle = values.length >> 1
  return Expr.connect(
    balancedConnect(values.slice(0, middle)),
    balancedConnect(values.slice(middle)),
  )
}

// ##############################
// Suites
// ##############################

const vertex = DirectedGraph.vertex(Order.Number)

/** Build one graph, then run every query and transformation on it. */
const suite = (workload: string, n: number, build: () => DirectedGraph.DirectedGraph<number>) =>
  Effect.gen(function* () {
    const graph = yield* measure('build', workload, n, build)
    const vertices = DirectedGraph.vertexList(graph)
    yield* measure('successors (all)', workload, n, () =>
      vertices.map((value) => DirectedGraph.successors(graph, value)),
    )
    yield* measure('reverse', workload, n, () => DirectedGraph.reverse(graph))
    yield* measure('induce (half)', workload, n, () =>
      DirectedGraph.induce(graph, (value) => value % 2 === 0),
    )
    yield* measure('mapVertices (merge pairs)', workload, n, () =>
      DirectedGraph.mapVertices(graph, (value) => value >> 1, Order.Number),
    )
    yield* measure('equals (self)', workload, n, () =>
      DirectedGraph.equals(graph, graph, Order.Number),
    )
    const made = yield* measure('DirectedAcyclicGraph.make', workload, n, () =>
      DirectedAcyclicGraph.make(graph),
    )
    if (Result.isSuccess(made)) {
      yield* measure('DirectedAcyclicGraph.topologicalOrder', workload, n, () =>
        DirectedAcyclicGraph.topologicalOrder(made.success),
      )
    }
  })

const scale = Number(process.argv[2] ?? 1)
const sizes = (base: readonly number[]) => base.map((n) => Math.round(n * scale))

const workloads = Effect.gen(function* () {
  for (const n of sizes([1_000, 10_000, 100_000])) {
    const edges = sparseEdges(n, 4)
    yield* suite('path (evaluate)', n, () =>
      DirectedGraph.evaluate(Expr.path(range(n)), Order.Number),
    )
    yield* suite('sparse (evaluate)', n, () =>
      DirectedGraph.evaluate(Expr.edges(edges), Order.Number),
    )
    yield* suite('sparse (fromVerticesAndEdges)', n, () =>
      DirectedGraph.fromVerticesAndEdges([], edges, Order.Number),
    )
  }
  for (const n of sizes([100, 300, 1_000])) {
    yield* suite('dense (evaluate)', n, () =>
      DirectedGraph.evaluate(balancedConnect(range(n)), Order.Number),
    )
  }
  // Each overlay copies and re-sorts everything so far.
  for (const n of sizes([100, 300, 1_000])) {
    yield* suite('path (overlay one edge at a time)', n, () =>
      range(n - 1).reduce(
        (graph, index) => graph.overlay(vertex(index).connect(vertex(index + 1))),
        DirectedGraph.empty(Order.Number),
      ),
    )
  }
})

// #######################################
// REPORT
// #######################################

// The first pass only warms up the JIT, so its spans go to the default tracer.
const repetitions = 5
await Effect.runPromise(
  Effect.andThen(
    workloads,
    Effect.withTracer(Effect.repeat(workloads, { times: repetitions - 1 }), recording),
  ),
)

const median = (values: number[]) =>
  Arr.getUnsafe(
    values.toSorted((a, b) => a - b),
    values.length >> 1,
  )
const rows = new Map<string, { durations: number[]; retained: number[] }>()
for (const span of spans) {
  if (span.status._tag !== 'Ended') continue
  const key = `${span.attributes.get('workload')}\t${span.attributes.get('n')}\t${span.name}`
  const row = rows.get(key) ?? { durations: [], retained: [] }
  row.durations.push(Number(span.status.endTime - span.status.startTime) / 1e6)
  row.retained.push(span.attributes.get('heap.retained') as number)
  rows.set(key, row)
}

console.log(`median of ${repetitions} runs; heap is retained by the result after GC`)
console.log(['workload', 'n', 'operation', 'ms', 'heap KiB'].join('\t'))
for (const [key, { durations, retained }] of rows) {
  console.log(`${key}\t${median(durations).toFixed(2)}\t${Math.round(median(retained) / 1024)}`)
}
