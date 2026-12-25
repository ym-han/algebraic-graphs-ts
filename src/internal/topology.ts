/**
 * Graph representation shared by DirectedGraph and DirectedAcyclicGraph. Internal, except that
 * `directed-graph.ts` re-exports the `DirectedGraph` interface publicly.
 */
/* oxlint-disable typescript/no-non-null-assertion -- vertices are addressed by position, and positions index arrays of the same length by construction */
import type { Order } from 'effect'

declare const DirectedGraphTypeId: unique symbol

// #######################################
// TYPES
// #######################################

/**
 * Immutable directed topology with unique edges; self-loops and cycles are permitted.
 * Vertex payloads remain caller-owned and their comparison behavior must remain stable
 * for the graph's lifetime.
 */
export interface DirectedGraph<A> {
  readonly [DirectedGraphTypeId]: (value: A) => A
  /** Union topology. Both graphs must carry the same comparator function. */
  overlay(other: DirectedGraph<A>): DirectedGraph<A>
  /** Add every left-to-right edge. Both graphs must carry the same comparator function. */
  connect(other: DirectedGraph<A>): DirectedGraph<A>
}

/**
 * Vertices are sorted and distinct under `order`. Neighbours are ascending positions into
 * `vertices`, so they cannot dangle and are already in comparator order. Other views are
 * derived from `successors` on first use: transformations never read them, yet building them
 * eagerly took most of a graph's memory and of each transformation's time.
 */
class State<A> {
  #predecessors: readonly (readonly number[])[] | undefined
  #edges: readonly (readonly [A, A])[] | undefined
  #successorValues: readonly (readonly A[])[] | undefined
  #predecessorValues: readonly (readonly A[])[] | undefined

  constructor(
    readonly order: Order.Order<A>,
    readonly vertices: readonly A[],
    readonly successors: readonly (readonly number[])[],
  ) {
    // Freezing leaves #private fields writable, so the caches can still be filled.
    Object.freeze(this)
  }

  getPredecessors(): readonly (readonly number[])[] {
    return (this.#predecessors ??= invert(this.vertices.length, this.successors))
  }

  getEdges(): readonly (readonly [A, A])[] {
    return (this.#edges ??= Object.freeze(
      this.successors.flatMap((targets, source) =>
        targets.map((target) =>
          Object.freeze([this.vertices[source]!, this.vertices[target]!] as const),
        ),
      ),
    ))
  }

  getSuccessorValues(): readonly (readonly A[])[] {
    return (this.#successorValues ??= valuesAt(this.vertices, this.successors))
  }

  getPredecessorValues(): readonly (readonly A[])[] {
    return (this.#predecessorValues ??= valuesAt(this.vertices, this.getPredecessors()))
  }

  /** Swaps the adjacency lists, sharing them with this state. */
  reversed(): State<A> {
    const reversed = new State(this.order, this.vertices, this.getPredecessors())
    // Our successors are its predecessors, so its predecessor cache starts filled.
    reversed.#predecessors = this.successors
    return reversed
  }
}

export type { State }

function invert(size: number, successors: readonly (readonly number[])[]) {
  const predecessors: number[][] = Array.from({ length: size }, () => [])
  for (const [source, targets] of successors.entries()) {
    for (const target of targets) predecessors[target]!.push(source)
  }
  // Copy each row: arrays grown by `push` keep spare capacity, roughly doubling this view's memory.
  return Object.freeze(predecessors.map((sources) => Object.freeze(sources.slice())))
}

function valuesAt<A>(vertices: readonly A[], rows: readonly (readonly number[])[]) {
  return Object.freeze(
    rows.map((positions) => Object.freeze(positions.map((position) => vertices[position]!))),
  )
}

// #######################################
// OPAQUE GRAPH VALUE
// #######################################

class GraphValue<A> implements DirectedGraph<A> {
  declare readonly [DirectedGraphTypeId]: (value: A) => A
  readonly #state: State<A>

  constructor(state: State<A>) {
    this.#state = state
    Object.freeze(this)
  }

  overlay(other: DirectedGraph<A>): DirectedGraph<A> {
    return combine(this, other, noConnections)
  }

  connect(other: DirectedGraph<A>): DirectedGraph<A> {
    return combine(this, other, leftToRight)
  }

  static state<A>(graph: DirectedGraph<A>): State<A> {
    return (graph as GraphValue<A>).#state
  }
}

export function stateOf<A>(graph: DirectedGraph<A>): State<A> {
  return GraphValue.state(graph)
}

// #######################################
// CONSTRUCTION
// #######################################

// ##############################
// From positions
// ##############################

/**
 * Trusts its input: `vertices` sorted and distinct under `order`, and one ascending list of
 * in-range positions per vertex in `successors`. Freezes `vertices` and each row in place;
 * rows may be shared with other graphs.
 */
export function fromPositions<A>(
  order: Order.Order<A>,
  vertices: readonly A[],
  successors: readonly (readonly number[])[],
): DirectedGraph<A> {
  return new GraphValue(
    new State(
      order,
      Object.freeze(vertices),
      Object.freeze(successors.map((targets) => Object.freeze(targets))),
    ),
  )
}

// ##############################
// Edge building
// ##############################

/**
 * The second phase of construction: once the vertex list is fixed, edges between positions
 * are added in any order, duplicates collapse, and `build` sorts them into a graph. A builder
 * is created together with the positions it accepts.
 */
export class EdgeBuilder<A> {
  #outgoing: Set<number>[] | undefined

  private constructor(
    readonly order: Order.Order<A>,
    readonly vertices: readonly A[],
  ) {}

  /**
   * Allocated on first use, so a builder read only for its vertices (as in mapVertices'
   * shortcut) allocates no Sets. Sets drop repeated edges as they arrive, so memory tracks
   * distinct edges.
   */
  #rows(): Set<number>[] {
    return (this.#outgoing ??= this.vertices.map(() => new Set()))
  }

  /** `positions[i]` is the position of `values[i]`; first representatives win. */
  static normalizing<A>(values: readonly A[], order: Order.Order<A>) {
    const { vertices, positions } = normalize(values, order)
    return { builder: new EdgeBuilder(order, vertices), positions }
  }

  /** Both states must share `order`; left representatives win. */
  static merging<A>(left: State<A>, right: State<A>) {
    const { vertices, leftPositions, rightPositions } = mergeVertices(
      left.vertices,
      right.vertices,
      left.order,
    )
    return { builder: new EdgeBuilder(left.order, vertices), leftPositions, rightPositions }
  }

  add(source: number, target: number): void {
    this.#rows()[source]!.add(target)
  }

  /** Every source to every target. */
  connectAll(sources: Iterable<number>, targets: ReadonlySet<number> | readonly number[]): void {
    const rows = this.#rows()
    for (const source of sources) {
      const row = rows[source]!
      for (const target of targets) row.add(target)
    }
  }

  /** Each edge in successor `rows`, renumbering position `i` to `positions[i]`. */
  addRenumbered(rows: readonly (readonly number[])[], positions: readonly number[]): void {
    const outgoing = this.#rows()
    for (const [source, targets] of rows.entries()) {
      const row = outgoing[positions[source]!]!
      for (const target of targets) row.add(positions[target]!)
    }
  }

  toGraph(): DirectedGraph<A> {
    return fromPositions(
      this.order,
      this.vertices,
      this.#rows().map((targets) => [...targets].sort((left, right) => left - right)),
    )
  }
}

/** What a combination's connections may do: add edges, but not build. */
type EdgeSink = Pick<EdgeBuilder<unknown>, 'add' | 'connectAll'>

/**
 * Sort and deduplicate, keeping the first-encountered value among those `compare` equates.
 * `positions[i]` is the position of `values[i]` among the returned vertices.
 */
function normalize<A>(
  values: readonly A[],
  compare: Order.Order<A>,
): { vertices: A[]; positions: number[] } {
  // Stable sorting of indices keeps encounter order among equivalent values, without a
  // wrapper object per value.
  // Not done: collapsing Object.is-identical values before sorting sped up repeated primitives
  // 1.5-2x, but adds a phase and must keep -0 apart from +0, which Map merges.
  const sorted = values
    .map((_, index) => index)
    .sort((left, right) => compare(values[left]!, values[right]!))
  const vertices: A[] = []
  const positions: number[] = Array.from({ length: values.length }, () => 0)
  for (const index of sorted) {
    const value = values[index]!
    if (vertices.length === 0 || compare(vertices[vertices.length - 1]!, value) !== 0) {
      vertices.push(value)
    }
    positions[index] = vertices.length - 1
  }
  return { vertices, positions }
}

/** Returns the comparator-equal position in a sorted vertex array, or -1. */
export function indexOf<A>(vertices: readonly A[], value: A, compare: Order.Order<A>): number {
  let low = 0
  let high = vertices.length - 1
  while (low <= high) {
    const middle = (low + high) >>> 1
    const ordering = compare(vertices[middle]!, value)
    if (ordering === 0) return middle
    if (ordering < 0) low = middle + 1
    else high = middle - 1
  }
  return -1
}

// #######################################
// TRANSFORMATIONS
// #######################################

// ##############################
// Vertex mapping
// ##############################

/**
 * Requires `images[i]` to be the image of `vertexList(graph)[i]`, i.e. of the i-th vertex in
 * comparator order; target identity may merge vertices.
 */
export function withVertexImages<A, B>(
  graph: DirectedGraph<A>,
  images: readonly B[],
  targetOrder: Order.Order<B>,
): DirectedGraph<B> {
  const { successors } = stateOf(graph)
  const { builder, positions } = EdgeBuilder.normalizing(images, targetOrder)
  // An order-preserving injection keeps every position, so the rows are shared as they are,
  // skipping the Sets and the re-sort.
  if (positions.every((position, index) => position === index)) {
    return fromPositions(targetOrder, builder.vertices, successors)
  }
  builder.addRenumbered(successors, positions)
  return builder.toGraph()
}

// ##############################
// Selection
// ##############################

/** Calls `keep` once per vertex, in comparator order. */
export function induced<A>(graph: DirectedGraph<A>, keep: (value: A) => boolean): DirectedGraph<A> {
  const state = stateOf(graph)
  const vertices: A[] = []
  // Kept vertices stay sorted and distinct. A dropped vertex has no new position.
  const renumbered = state.vertices.map((value) =>
    keep(value) ? vertices.push(value) - 1 : undefined,
  )

  const successors: number[][] = []
  state.successors.forEach((targets, source) => {
    if (renumbered[source] === undefined) return
    const row: number[] = []
    for (const target of targets) {
      const position = renumbered[target]
      if (position !== undefined) row.push(position)
    }
    // Trim spare capacity before retaining the row in the graph.
    successors.push(row.slice())
  })

  return fromPositions(state.order, vertices.slice(), successors)
}

// ##############################
// Reversal
// ##############################

/** `State.reversed` as a graph. */
export function reversedGraph<A>(graph: DirectedGraph<A>): DirectedGraph<A> {
  return new GraphValue(stateOf(graph).reversed())
}

// ##############################
// Combination
// ##############################

/**
 * Adds edges between the operands of a combination, given the merged positions of the left
 * and right vertices.
 */
export type Connections = (
  edges: EdgeSink,
  left: readonly number[],
  right: readonly number[],
) => void

/** `overlay`: no edges beyond the operands' own. */
export const noConnections: Connections = () => {}

/** `connect`: every left vertex to every right vertex. */
export const leftToRight: Connections = (edges, left, right) => edges.connectAll(left, right)

export function combine<A>(
  left: DirectedGraph<A>,
  right: DirectedGraph<A>,
  connections: Connections,
): DirectedGraph<A> {
  const leftState = stateOf(left)
  const rightState = stateOf(right)
  // Function identity is checkable; equivalence of arbitrary comparators is not. A per-constructor
  // type tag (as in Haskell's ST) could reject mixing statically, but it would add a type
  // parameter to every graph and forbid combining graphs from separately created constructors
  // that share an order, so branded vertex types plus this check were preferred.
  if (leftState.order !== rightState.order) {
    throw new TypeError('Graph composition requires the same Order function on both operands')
  }

  // Merge the sorted vertex lists; on ties the left representative wins
  const { builder, leftPositions, rightPositions } = EdgeBuilder.merging(leftState, rightState)

  // Re-index both operands' edges, then add the connections between them
  builder.addRenumbered(leftState.successors, leftPositions)
  builder.addRenumbered(rightState.successors, rightPositions)
  connections(builder, leftPositions, rightPositions)

  return builder.toGraph()
}

/**
 * Returns the sorted union of two vertex lists and their new vertex positions.
 *
 * **Precondition**
 * Both lists are sorted and duplicate-free under `compare`.
 *
 * **Postcondition**
 * The returned object has three fields.
 *
 * - `vertices` holds the sorted, duplicate-free union under `compare`.
 * - `leftPositions[i]` gives the index in `vertices` for `left[i]`.
 * - `rightPositions[j]` gives the index in `vertices` for `right[j]`.
 *
 * If `left[i]` and `right[j]` compare equal, both position arrays give the same
 * index, and `vertices` holds `left[i]` at that index.
 * Callers can use the position arrays to translate edge endpoints into the merged list.
 */
function mergeVertices<A>(left: readonly A[], right: readonly A[], compare: Order.Order<A>) {
  const vertices: A[] = []
  const leftPositions: number[] = []
  const rightPositions: number[] = []
  const leftValues = left.values()
  const rightValues = right.values()
  let leftHead = leftValues.next()
  let rightHead = rightValues.next()

  while (!leftHead.done && !rightHead.done) {
    const ordering = compare(leftHead.value, rightHead.value)
    const position = vertices.length
    if (ordering > 0) {
      vertices.push(rightHead.value)
      rightPositions.push(position)
      rightHead = rightValues.next()
      continue
    }
    // As in `normalize`, only 0 is a tie. NaN from an invalid comparator still advances left.
    vertices.push(leftHead.value)
    leftPositions.push(position)
    leftHead = leftValues.next()
    if (ordering === 0) {
      rightPositions.push(position)
      rightHead = rightValues.next()
    }
  }

  // Once either list is exhausted, the remaining vertices are already in order.
  while (!leftHead.done) {
    leftPositions.push(vertices.push(leftHead.value) - 1)
    leftHead = leftValues.next()
  }
  while (!rightHead.done) {
    rightPositions.push(vertices.push(rightHead.value) - 1)
    rightHead = rightValues.next()
  }

  return { vertices, leftPositions, rightPositions }
}

// #######################################
// EQUALITY
// #######################################

/** Exact topology after interpreting both graphs under `compare`. */
export function sameTopology<A>(
  left: DirectedGraph<A>,
  right: DirectedGraph<A>,
  compare: Order.Order<A>,
): boolean {
  const normalizedLeft = interpretedUnder(left, compare)
  const normalizedRight = interpretedUnder(right, compare)
  // With aligned vertex lists, equal successor positions mean equal edges.
  return (
    normalizedLeft.vertices.length === normalizedRight.vertices.length &&
    normalizedLeft.vertices.every(
      (value, index) => compare(value, normalizedRight.vertices[index]!) === 0,
    ) &&
    normalizedLeft.successors.every((targets, index) => {
      const other = normalizedRight.successors[index]!
      return (
        targets.length === other.length && targets.every((target, slot) => target === other[slot])
      )
    })
  )
}

/**
 * Fast path: a graph whose Order is `compare` itself (the same function) is already sorted
 * and distinct under it, so it needs no re-sort.
 */
function interpretedUnder<A>(graph: DirectedGraph<A>, compare: Order.Order<A>): State<A> {
  const state = stateOf(graph)
  return state.order === compare ? state : stateOf(withVertexImages(graph, state.vertices, compare))
}
