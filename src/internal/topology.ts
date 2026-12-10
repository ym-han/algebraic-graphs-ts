/** Graph representation shared by DirectedGraph and Dag; not part of the public API. */
import type { Order } from 'effect'

declare const DirectedGraphTypeId: unique symbol

// #######################################
// TYPES
// #######################################

/** Payloads and their comparison behavior must remain stable for this value's lifetime. */
export interface DirectedGraph<A> {
  readonly [DirectedGraphTypeId]: (value: A) => A
  /** Union topology. Both graphs must carry the same comparator function. */
  overlay(other: DirectedGraph<A>): DirectedGraph<A>
  /** Add every left-to-right edge. Both graphs must carry the same comparator function. */
  connect(other: DirectedGraph<A>): DirectedGraph<A>
}

/**
 * Vertices are sorted and distinct under `order`. Neighbours are ascending positions into
 * `vertices`, so they cannot dangle and are already in comparator order. Every other view is
 * derived from `successors` on first use, so graphs that are only transformed never build them;
 * built eagerly, they took most of a graph's memory and most of the time of each transformation.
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
    // Private memo fields stay writable; freezing still seals the public views.
    Object.freeze(this)
  }

  get predecessors(): readonly (readonly number[])[] {
    return (this.#predecessors ??= invert(this.vertices.length, this.successors))
  }

  get edges(): readonly (readonly [A, A])[] {
    return (this.#edges ??= Object.freeze(
      this.successors.flatMap((targets, source) =>
        targets.map((target) =>
          Object.freeze([this.vertices[source]!, this.vertices[target]!] as const),
        ),
      ),
    ))
  }

  get successorValues(): readonly (readonly A[])[] {
    return (this.#successorValues ??= valuesAt(this.vertices, this.successors))
  }

  get predecessorValues(): readonly (readonly A[])[] {
    return (this.#predecessorValues ??= valuesAt(this.vertices, this.predecessors))
  }

  /** Swaps the two adjacency lists, sharing their arrays with this state. */
  reversed(): State<A> {
    const reversed = new State(this.order, this.vertices, this.predecessors)
    // This state's successors are exactly the inverse, so they seed the cache.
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
  // Copy each row: arrays grown by `push` keep spare capacity, doubling this view's size.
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
 * rows may already be frozen and shared with other graphs.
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

/** Swaps the adjacency lists, sharing them with `graph`, so reversing copies nothing. */
export function reversedGraph<A>(graph: DirectedGraph<A>): DirectedGraph<A> {
  return new GraphValue(stateOf(graph).reversed())
}

/** As `fromPositions`, with each vertex's successors given as an unordered set of positions. */
export function fromOutgoing<A>(
  order: Order.Order<A>,
  vertices: readonly A[],
  outgoing: readonly Set<number>[],
): DirectedGraph<A> {
  return fromPositions(
    order,
    vertices,
    outgoing.map((targets) => [...targets].sort((left, right) => left - right)),
  )
}

// ##############################
// From indexed edges
// ##############################

/**
 * Sort and deduplicate, retaining the first encountered representative of each identity.
 * `positions[i]` is the position of `values[i]` among the returned vertices.
 */
export function normalize<A>(
  values: readonly A[],
  compare: Order.Order<A>,
): { vertices: A[]; positions: number[] } {
  // Stable sorting of indices keeps encounter order among equivalent values, without a
  // wrapper object per value.
  // Possible optimization: collapse Object.is-identical values before sorting, since a lawful
  // order equates them. That sped up edge-list construction 1.5-2x on repeated primitives, but
  // needs a third phase and care with -0, which Map conflates with +0.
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

/**
 * Normalize `values`, retaining the first occurrence of each identity, and add each edge,
 * given as a pair of indices into `values` (not positions in the result).
 */
export function fromIndexedEdges<A>(
  values: readonly A[],
  edges: Iterable<readonly [number, number]>,
  order: Order.Order<A>,
): DirectedGraph<A> {
  const { vertices, positions } = normalize(values, order)
  const outgoing = vertices.map(() => new Set<number>())
  for (const [source, target] of edges) outgoing[positions[source]!]!.add(positions[target]!)
  return fromOutgoing(order, vertices, outgoing)
}

/** Adds the edges of `state`, renumbering position `i` to `positions[i]`. */
function addEdges<A>(outgoing: Set<number>[], state: State<A>, positions: readonly number[]) {
  for (const [source, targets] of state.successors.entries()) {
    for (const target of targets) outgoing[positions[source]!]!.add(positions[target]!)
  }
}

// #######################################
// TRANSFORMATIONS
// #######################################

// ##############################
// Vertex mapping
// ##############################

/** `mapped[i]` is the image of the vertex at position `i`; target identity may merge vertices. */
export function withMappedVertices<A, B>(
  state: State<A>,
  mapped: readonly B[],
  targetOrder: Order.Order<B>,
): DirectedGraph<B> {
  const { vertices, positions } = normalize(mapped, targetOrder)
  // An order-preserving injection keeps every position, so the successor lists carry over.
  if (positions.every((position, index) => position === index)) {
    return fromPositions(targetOrder, vertices, state.successors)
  }
  const outgoing = vertices.map(() => new Set<number>())
  addEdges(outgoing, state, positions)
  return fromOutgoing(targetOrder, vertices, outgoing)
}

// ##############################
// Combination
// ##############################

/**
 * Adds edges between the operands of a combination, given the merged positions of the left
 * and right vertices.
 */
export type Connections = (
  outgoing: Set<number>[],
  left: readonly number[],
  right: readonly number[],
) => void

/** `overlay`: no edges beyond the operands' own. */
export const noConnections: Connections = () => {}

/** `connect`: every left vertex to every right vertex. */
export const leftToRight: Connections = (outgoing, left, right) => {
  for (const source of left) {
    for (const target of right) outgoing[source]!.add(target)
  }
}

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
  const { vertices, leftPositions, rightPositions } = mergeVertices(
    leftState.vertices,
    rightState.vertices,
    leftState.order,
  )

  // Re-index both operands' edges, then add the connections between them
  const outgoing = vertices.map(() => new Set<number>())
  addEdges(outgoing, leftState, leftPositions)
  addEdges(outgoing, rightState, rightPositions)
  connections(outgoing, leftPositions, rightPositions)
  return fromOutgoing(leftState.order, vertices, outgoing)
}

/**
 * Both lists must be sorted and distinct under `compare`; on ties `left`'s value is kept.
 * A linear merge, rather than sorting the concatenation, since both are already sorted.
 * `leftPositions[i]` is the merged position of `left[i]`, and likewise for `right`.
 */
function mergeVertices<A>(left: readonly A[], right: readonly A[], compare: Order.Order<A>) {
  const vertices: A[] = []
  const leftPositions: number[] = []
  const rightPositions: number[] = []
  let l = 0
  let r = 0
  while (l < left.length || r < right.length) {
    // An exhausted list orders after everything.
    const ordering = l === left.length ? 1 : r === right.length ? -1 : compare(left[l]!, right[r]!)
    // As in `normalize`, only 0 is a tie. Taking left on anything else not positive (such as
    // NaN from an unlawful comparator) means the merge always advances.
    const takeLeft = !(ordering > 0)
    const takeRight = ordering >= 0
    vertices.push(takeLeft ? left[l]! : right[r]!)
    if (takeLeft) leftPositions[l++] = vertices.length - 1
    if (takeRight) rightPositions[r++] = vertices.length - 1
  }
  return { vertices, leftPositions, rightPositions }
}
