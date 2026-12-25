/** Directed acyclic graphs: wrappers around a `DirectedGraph` checked to have no cycles. */
/* oxlint-disable typescript/no-non-null-assertion -- vertices are addressed by position, and positions index arrays of the same length by construction */
import { Effect, Result, type Order } from 'effect'
import * as Directed from './directed-graph.js'
import { MinHeap } from './internal/min-heap.js'
import { stateOf, withVertexImages, type State } from './internal/topology.js'

// #######################################
// DATA STRUCTURE
// #######################################

declare const DirectedAcyclicGraphTypeId: unique symbol

/** An immutable directed graph already checked to be acyclic. */
export interface DirectedAcyclicGraph<A> {
  readonly [DirectedAcyclicGraphTypeId]: (value: A) => A
}

export interface CycleDetected<A> {
  readonly _tag: 'CycleDetected'
  /**
   * A simple cycle of graph representatives, starting at its smallest vertex. Each vertex
   * has an edge to the next, and the last to the first; a self-loop is `[a]`.
   */
  readonly cycle: readonly [A, ...A[]]
}

// ##############################
// Trusted wrapper
// ##############################

class DirectedAcyclicGraphValue<A> implements DirectedAcyclicGraph<A> {
  declare readonly [DirectedAcyclicGraphTypeId]: (value: A) => A
  #topologicalOrder: ReadonlyArray<A> | undefined

  /** Trusts that `graph` is acyclic. */
  constructor(readonly graph: Directed.DirectedGraph<A>) {
    // Freezing leaves #private fields writable, so the cache can still be filled.
    Object.freeze(this)
  }

  /** Computed on first request and then reused. */
  getTopologicalOrder(): ReadonlyArray<A> {
    return (this.#topologicalOrder ??= smallestTopologicalOrder(stateOf(this.graph)))
  }
}

function validated<A>(graph: Directed.DirectedGraph<A>): DirectedAcyclicGraph<A> {
  return new DirectedAcyclicGraphValue(graph)
}

function valueOf<A>(dag: DirectedAcyclicGraph<A>): DirectedAcyclicGraphValue<A> {
  return dag as DirectedAcyclicGraphValue<A>
}

/** Share the immutable topology without weakening the original value. */
export function toDirected<A>(dag: DirectedAcyclicGraph<A>): Directed.DirectedGraph<A> {
  return valueOf(dag).graph
}

// #######################################
// BASIC GRAPH CONSTRUCTION PRIMITIVES
// #######################################

export function empty<A>(order: Order.Order<A>): DirectedAcyclicGraph<A> {
  return validated(Directed.empty(order))
}

export function vertex<A>(order: Order.Order<A>): (value: A) => DirectedAcyclicGraph<A> {
  const singleton = Directed.vertex(order)
  return (value) => validated(singleton(value))
}

// #######################################
// GRAPH PROPERTIES
// #######################################

export function sources<A>(dag: DirectedAcyclicGraph<A>): ReadonlyArray<A> {
  return Directed.sources(toDirected(dag))
}

export function sinks<A>(dag: DirectedAcyclicGraph<A>): ReadonlyArray<A> {
  return Directed.sinks(toDirected(dag))
}

// #######################################
// GRAPH TRANSFORMATION
// #######################################

// ##############################
// Preserving acyclicity
// ##############################

export function reverse<A>(dag: DirectedAcyclicGraph<A>): DirectedAcyclicGraph<A> {
  return validated(Directed.reverse(toDirected(dag)))
}

/** Call the predicate once per vertex. Deletion preserves the existing acyclicity proof. */
export function induce<A>(
  dag: DirectedAcyclicGraph<A>,
  predicate: (value: A) => boolean,
): DirectedAcyclicGraph<A> {
  return validated(Directed.induce(toDirected(dag), predicate))
}

// ##############################
// Requiring revalidation
// ##############################

/** Identification can introduce cycles, including cycles longer than a self-loop. */
export function mapVertices<A, B>(
  dag: DirectedAcyclicGraph<A>,
  mapVertex: (value: A) => B,
  targetOrder: Order.Order<B>,
): Result.Result<DirectedAcyclicGraph<B>, CycleDetected<B>> {
  return make(Directed.mapVertices(toDirected(dag), mapVertex, targetOrder))
}

/**
 * Run sequentially in vertex-list order, once per semantic vertex, then validate.
 * Failure publishes no graph; effects already performed are not rolled back.
 */
export function mapVerticesEffect<A, B, E, R>(
  dag: DirectedAcyclicGraph<A>,
  mapVertex: (value: A) => Effect.Effect<B, E, R>,
  targetOrder: Order.Order<B>,
): Effect.Effect<DirectedAcyclicGraph<B>, E | CycleDetected<B>, R> {
  const graph = toDirected(dag)
  // Results line up with the vertex list, so no lookup is needed to place them.
  return Effect.flatMap(
    Effect.forEach(Directed.vertexList(graph), (value) => mapVertex(value)),
    (images) => Effect.fromResult(make(withVertexImages(graph, images, targetOrder))),
  )
}

// #######################################
// ALGORITHMS
// #######################################

// ##############################
// Topological sorting
// ##############################

/**
 * The smallest topological order under the graph's comparator: each vertex is the least
 * one whose predecessors all come before it. Equal graphs therefore give equal orders.
 */
// TODO(2026-12-10): Revisit whether to guarantee this order or leave it unspecified. An
// unspecified order would let induce/reverse reuse the parent's order and avoid the heap, but
// callers tend to depend on whatever order is returned, and equal graphs could then disagree.
export function topologicalOrder<A>(dag: DirectedAcyclicGraph<A>): ReadonlyArray<A> {
  return valueOf(dag).getTopologicalOrder()
}

/**
 * `topologicalOrder` for a graph not yet known to be acyclic, when the checked graph isn't
 * needed. A cycle is reported as by `make`.
 */
export function topologicalSort<A>(
  graph: Directed.DirectedGraph<A>,
): Result.Result<ReadonlyArray<A>, CycleDetected<A>> {
  return Result.map(make(graph), topologicalOrder)
}

/**
 * Returns the lexicographically first topological order under `state.order`.
 *
 * **Precondition**
 * The graph represented by `state` is acyclic.
 *
 * **Postcondition**
 * The returned array is frozen and contains each vertex exactly once. For every
 * edge, its source appears before its target.
 */
function smallestTopologicalOrder<A>(state: State<A>): readonly A[] {
  const { vertices, successors } = state
  const unplaced = state.getPredecessors().map((sources) => sources.length)
  const ready = new MinHeap()
  for (const [position, count] of unplaced.entries()) if (count === 0) ready.push(position)
  const order: A[] = []
  for (let next = ready.pop(); next !== undefined; next = ready.pop()) {
    order.push(vertices[next]!)
    for (const target of successors[next]!) if (--unplaced[target]! === 0) ready.push(target)
  }
  return Object.freeze(order)
}

// #######################################
// CONVERSION TO ACYCLIC GRAPHS
// #######################################

/** Validate using iterative DFS; failures carry actual cycle edges, not leftover vertices. */
export function make<A>(
  graph: Directed.DirectedGraph<A>,
): Result.Result<DirectedAcyclicGraph<A>, CycleDetected<A>> {
  const { vertices, successors } = stateOf(graph)

  // ### Initialize the DFS state ###
  // DFS state: white=0, grey=1 (on stack), black=2
  const colors = new Uint8Array(vertices.length)
  const stackIndex = new Int32Array(vertices.length).fill(-1)
  const stack: { vertex: number; next: number }[] = []

  // ### Search from every unvisited root ###
  for (let root = 0; root < vertices.length; root++) {
    if (colors[root] !== 0) continue
    colors[root] = 1
    stackIndex[root] = 0
    stack.push({ vertex: root, next: 0 })

    while (stack.length > 0) {
      // Finish a vertex once its successors are exhausted
      const frame = stack[stack.length - 1]!
      const neighbors = successors[frame.vertex]!
      if (frame.next === neighbors.length) {
        colors[frame.vertex] = 2
        stackIndex[frame.vertex] = -1
        stack.pop()
        continue
      }

      // Back edge: report the cycle
      const next = neighbors[frame.next++]!
      if (colors[next] === 1) {
        // The stack from `next` upwards is a path back to it. Positions follow comparator
        // order, so rotating to the least position starts the cycle at its smallest vertex.
        const path = stack.slice(stackIndex[next]!).map(({ vertex }) => vertex)
        const smallest = path.reduce((left, right) => Math.min(left, right))
        const least = path.indexOf(smallest)
        const rest = [...path.slice(least + 1), ...path.slice(0, least)]
        const cycle: readonly [A, ...A[]] = [
          vertices[smallest]!,
          ...rest.map((position) => vertices[position]!),
        ]
        return Result.fail(
          Object.freeze({ _tag: 'CycleDetected' as const, cycle: Object.freeze(cycle) }),
        )
      }

      // Tree edge: descend
      if (colors[next] === 0) {
        colors[next] = 1
        stackIndex[next] = stack.length
        stack.push({ vertex: next, next: 0 })
      }
    }
  }

  // No back edge found
  return Result.succeed(validated(graph))
}
