/** Validated acyclic topology. Arbitrary vertex identification must be checked again. */
import { Effect, Result, type Order } from 'effect'
import * as Directed from './directed-graph.js'
import { induced, stateOf, withMappedVertices } from './internal/topology.js'

const state: unique symbol = Symbol('Dag')

// #######################################
// TYPES
// #######################################

/** An immutable graph with a previously established topological order. */
export interface Dag<A> {
  readonly [state]: {
    readonly graph: Directed.DirectedGraph<A>
    /** Vertex positions, kept so transformations can reuse the order without lookups. */
    readonly positions: ReadonlyArray<number>
    readonly topological: ReadonlyArray<A>
  }
}

export interface CycleDetected<A> {
  readonly _tag: 'CycleDetected'
  /** A closed directed walk, including its repeated endpoint. */
  readonly cycle: readonly [A, ...A[], A]
}

// #######################################
// CONSTRUCTION
// #######################################

// ##############################
// Trusted wrapper
// ##############################

/** Trusts that `positions` is a topological order of `graph`'s vertex positions. */
function validated<A>(graph: Directed.DirectedGraph<A>, positions: ReadonlyArray<number>): Dag<A> {
  const { vertices } = stateOf(graph)
  return Object.freeze({
    [state]: Object.freeze({
      graph,
      positions: Object.freeze([...positions]),
      topological: Object.freeze(positions.map((position) => vertices[position]!)),
    }),
  })
}

// ##############################
// Validation
// ##############################

/** Validate using iterative DFS; failures carry actual cycle edges, not leftover vertices. */
export function make<A>(graph: Directed.DirectedGraph<A>): Result.Result<Dag<A>, CycleDetected<A>> {
  const { vertices, successors } = stateOf(graph)
  // DFS state: white=0, grey=1 (on stack), black=2
  const colors = new Uint8Array(vertices.length)
  const stackIndex = new Int32Array(vertices.length).fill(-1)
  const finished: number[] = []
  const stack: { vertex: number; next: number }[] = []

  // Iterate over every DFS root
  for (let root = 0; root < vertices.length; root++) {
    if (colors[root] !== 0) continue
    colors[root] = 1
    stackIndex[root] = 0
    stack.push({ vertex: root, next: 0 })

    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!
      const neighbors = successors[frame.vertex]!
      if (frame.next === neighbors.length) {
        colors[frame.vertex] = 2
        stackIndex[frame.vertex] = -1
        finished.push(frame.vertex)
        stack.pop()
        continue
      }

      const next = neighbors[frame.next++]!
      if (colors[next] === 1) {
        // The stack from `next` upwards is a path back to it; closing it gives the cycle.
        const start = vertices[next]!
        const path = stack.slice(stackIndex[next]! + 1).map(({ vertex }) => vertices[vertex]!)
        const cycle: readonly [A, ...A[], A] = [start, ...path, start]
        return Result.fail(
          Object.freeze({ _tag: 'CycleDetected' as const, cycle: Object.freeze(cycle) }),
        )
      }
      if (colors[next] === 0) {
        colors[next] = 1
        stackIndex[next] = stack.length
        stack.push({ vertex: next, next: 0 })
      }
    }
  }

  // Reverse post-order is a topological order
  return Result.succeed(validated(graph, finished.reverse()))
}

// ##############################
// Trivial dags
// ##############################

export function empty<A>(order: Order.Order<A>): Dag<A> {
  return validated(Directed.empty(order), [])
}

export function vertex<A>(order: Order.Order<A>): (value: A) => Dag<A> {
  const singleton = Directed.vertex(order)
  return (value) => validated(singleton(value), [0])
}

// #######################################
// QUERIES
// #######################################

/** Share the immutable topology without weakening the original value. */
export function toDirected<A>(dag: Dag<A>): Directed.DirectedGraph<A> {
  return dag[state].graph
}

/** A deterministic topological order; unrelated vertices need not be in comparator order. */
export function topologicalOrder<A>(dag: Dag<A>): ReadonlyArray<A> {
  return dag[state].topological
}

export function sources<A>(dag: Dag<A>): ReadonlyArray<A> {
  return Directed.sources(toDirected(dag))
}

export function sinks<A>(dag: Dag<A>): ReadonlyArray<A> {
  return Directed.sinks(toDirected(dag))
}

// #######################################
// TRANSFORMATIONS
// #######################################

// ##############################
// Preserving acyclicity
// ##############################

/** Call the predicate once per vertex. Deletion preserves the existing acyclicity proof. */
export function induce<A>(dag: Dag<A>, predicate: (value: A) => boolean): Dag<A> {
  const source = stateOf(toDirected(dag))
  const keep = source.vertices.map((value) => predicate(value))
  const { graph, renumbered } = induced(source, keep)
  return validated(
    graph,
    dag[state].positions
      .filter((position) => keep[position])
      .map((position) => renumbered[position]!),
  )
}

export function reverse<A>(dag: Dag<A>): Dag<A> {
  return validated(Directed.reverse(toDirected(dag)), [...dag[state].positions].reverse())
}

// ##############################
// Requiring revalidation
// ##############################

/** Identification can introduce cycles, including cycles longer than a self-loop. */
export function mapVertices<A, B>(
  dag: Dag<A>,
  mapVertex: (value: A) => B,
  targetOrder: Order.Order<B>,
): Result.Result<Dag<B>, CycleDetected<B>> {
  return make(Directed.mapVertices(toDirected(dag), mapVertex, targetOrder))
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
  const source = stateOf(toDirected(dag))
  // Results line up with vertex positions, so no lookup is needed to place them.
  return Effect.flatMap(
    Effect.forEach(source.vertices, (value) => mapVertex(value)),
    (mapped) => Effect.fromResult(make(withMappedVertices(source, mapped, targetOrder))),
  )
}
