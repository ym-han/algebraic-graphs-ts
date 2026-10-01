/** Validated acyclic topology. Arbitrary vertex identification must be checked again. */
import { Effect, Result, type Order } from 'effect'
import * as Directed from './directed-graph.js'
import type { Expr } from './expression.js'
import { indexOf } from './internal/ordered.js'

const state: unique symbol = Symbol('Dag')

/** An immutable graph with a previously established topological order. */
export interface Dag<A> {
  readonly [state]: {
    readonly graph: Directed.DirectedGraph<A>
    readonly topological: ReadonlyArray<A>
  }
}

export interface CycleDetected<A> {
  readonly _tag: 'CycleDetected'
  /** A closed directed walk, including its repeated endpoint. */
  readonly cycle: readonly [A, A, ...A[]]
}

function validated<A>(graph: Directed.DirectedGraph<A>, topological: ReadonlyArray<A>): Dag<A> {
  return Object.freeze({
    [state]: Object.freeze({ graph, topological: Object.freeze([...topological]) }),
  })
}

/** Validate using iterative DFS; failures carry actual cycle edges, not leftover vertices. */
export function fromDirected<A>(
  graph: Directed.DirectedGraph<A>,
): Result.Result<Dag<A>, CycleDetected<A>> {
  const vertices = Directed.vertexList(graph)
  const compare = Directed.order(graph)
  const successors = vertices.map((value) =>
    Directed.successors(graph, value).map((next) => indexOf(vertices, next, compare)),
  )
  const colors = new Uint8Array(vertices.length)
  const positions = new Int32Array(vertices.length).fill(-1)
  const finished: A[] = []
  const stack: { vertex: number; next: number }[] = []

  for (let root = 0; root < vertices.length; root++) {
    if (colors[root] !== 0) continue
    colors[root] = 1
    positions[root] = 0
    stack.push({ vertex: root, next: 0 })

    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!
      const neighbors = successors[frame.vertex]!
      if (frame.next === neighbors.length) {
        colors[frame.vertex] = 2
        positions[frame.vertex] = -1
        finished.push(vertices[frame.vertex]!)
        stack.pop()
        continue
      }

      const next = neighbors[frame.next++]!
      if (colors[next] === 1) {
        const cycle = stack.slice(positions[next]!).map(({ vertex }) => vertices[vertex]!)
        cycle.push(vertices[next]!)
        return Result.fail(
          Object.freeze({
            _tag: 'CycleDetected' as const,
            cycle: Object.freeze(cycle) as readonly [A, A, ...A[]],
          }),
        )
      }
      if (colors[next] === 0) {
        colors[next] = 1
        positions[next] = stack.length
        stack.push({ vertex: next, next: 0 })
      }
    }
  }

  return Result.succeed(validated(graph, finished.reverse()))
}

export function compile<A>(
  expression: Expr<A>,
  order: Order.Order<A>,
): Result.Result<Dag<A>, CycleDetected<A>> {
  return fromDirected(Directed.evaluate(expression, order))
}

export function empty<A>(order: Order.Order<A>): Dag<A> {
  return validated(Directed.fromVerticesAndEdges([], [], order), [])
}

export function vertex<A>(value: A, order: Order.Order<A>): Dag<A> {
  return validated(Directed.fromVerticesAndEdges([value], [], order), [value])
}

/** Share the immutable topology without weakening the original value. */
export function toDirected<A>(dag: Dag<A>): Directed.DirectedGraph<A> {
  return dag[state].graph
}

/** Deterministic reverse DFS finishing order; unrelated vertices need not be sorted. */
export function topologicalOrder<A>(dag: Dag<A>): ReadonlyArray<A> {
  return dag[state].topological
}

export function sources<A>(dag: Dag<A>): ReadonlyArray<A> {
  return Directed.sources(toDirected(dag))
}

export function sinks<A>(dag: Dag<A>): ReadonlyArray<A> {
  return Directed.sinks(toDirected(dag))
}

/** Call the predicate once per vertex. Deletion preserves the existing acyclicity proof. */
export function induce<A>(dag: Dag<A>, predicate: (value: A) => boolean): Dag<A> {
  const graph = Directed.induce(toDirected(dag), predicate)
  return validated(
    graph,
    topologicalOrder(dag).filter((value) => Directed.hasVertex(graph, value)),
  )
}

export function reverse<A>(dag: Dag<A>): Dag<A> {
  return validated(Directed.reverse(toDirected(dag)), [...topologicalOrder(dag)].reverse())
}

/** Identification can introduce cycles, including cycles longer than a self-loop. */
export function mapVertices<A, B>(
  dag: Dag<A>,
  mapVertex: (value: A) => B,
  targetOrder: Order.Order<B>,
): Result.Result<Dag<B>, CycleDetected<B>> {
  return fromDirected(Directed.mapVertices(toDirected(dag), mapVertex, targetOrder))
}

/**
 * Run sequentially in vertex-list order, once per semantic vertex, then validate.
 * Failure publishes no graph; effects already performed are not rolled back.
 */
export function mapVerticesEffect<A, B, E, R>(
  dag: Dag<A>,
  mapVertex: (value: A) => Effect.Effect<B, E, R>,
  targetOrder: Order.Order<B>,
): Effect.Effect<Dag<B>, E | CycleDetected<B>, R> {
  const vertices = Directed.vertexList(toDirected(dag))
  const compare = Directed.order(toDirected(dag))
  return Effect.flatMap(
    Effect.forEach(vertices, (value) => mapVertex(value)),
    (mapped) =>
      Effect.fromResult(
        mapVertices<A, B>(dag, (value) => mapped[indexOf(vertices, value, compare)]!, targetOrder),
      ),
  )
}
