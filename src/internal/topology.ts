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
 * `vertices`, so they cannot dangle and are already in comparator order. The value views
 * are derived once for the public queries.
 */
export interface State<A> {
  readonly order: Order.Order<A>
  readonly vertices: readonly A[]
  readonly successors: readonly (readonly number[])[]
  readonly predecessors: readonly (readonly number[])[]
  readonly edges: readonly (readonly [A, A])[]
  readonly successorValues: readonly (readonly A[])[]
  readonly predecessorValues: readonly (readonly A[])[]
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
    return combine(this, other, false)
  }

  connect(other: DirectedGraph<A>): DirectedGraph<A> {
    return combine(this, other, true)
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
 * in-range positions per vertex in `successors`. Freezes the arrays it is given.
 */
export function fromPositions<A>(
  order: Order.Order<A>,
  vertices: readonly A[],
  successors: readonly (readonly number[])[],
): DirectedGraph<A> {
  const predecessors: number[][] = vertices.map(() => [])
  for (const [source, targets] of successors.entries()) {
    for (const target of targets) predecessors[target]!.push(source)
  }
  const values = (positions: readonly number[]) =>
    Object.freeze(positions.map((position) => vertices[position]!))
  return new GraphValue(
    Object.freeze({
      order,
      vertices: Object.freeze(vertices),
      successors: Object.freeze(successors.map((targets) => Object.freeze(targets))),
      predecessors: Object.freeze(predecessors.map((sources) => Object.freeze(sources))),
      edges: Object.freeze(
        successors.flatMap((targets, source) =>
          targets.map((target) => Object.freeze([vertices[source]!, vertices[target]!] as const)),
        ),
      ),
      successorValues: Object.freeze(successors.map(values)),
      predecessorValues: Object.freeze(predecessors.map(values)),
    }),
  )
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
  // Stable sorting keeps encounter order among equivalent values.
  // Wrap values so native sort does not special-case undefined vertices.
  const sorted = values
    .map((value, index) => ({ value, index }))
    .sort((left, right) => compare(left.value, right.value))
  const vertices: A[] = []
  const positions: number[] = Array.from({ length: values.length }, () => 0)
  let representative: { readonly value: A } | undefined
  for (const { value, index } of sorted) {
    if (representative === undefined || compare(representative.value, value) !== 0) {
      representative = { value }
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

function* positionEdges<A>(state: State<A>, offset = 0): Generator<readonly [number, number]> {
  for (const [source, targets] of state.successors.entries()) {
    for (const target of targets) yield [offset + source, offset + target]
  }
}

// #######################################
// TRANSFORMATIONS
// #######################################

// ##############################
// Induced subgraph
// ##############################

/**
 * `keep` has one flag per vertex position. Kept vertices stay sorted and distinct;
 * `renumbered` maps each kept old position to its new one and has holes for dropped ones.
 */
export function induced<A>(
  state: State<A>,
  keep: readonly boolean[],
): { graph: DirectedGraph<A>; renumbered: readonly number[] } {
  const kept: number[] = []
  const renumbered: number[] = []
  for (const [position, keepIt] of keep.entries()) {
    if (keepIt) {
      renumbered[position] = kept.length
      kept.push(position)
    }
  }
  const graph = fromPositions<A>(
    state.order,
    kept.map((position) => state.vertices[position]!),
    kept.map((position) =>
      state.successors[position]!.filter((target) => keep[target]).map(
        (target) => renumbered[target]!,
      ),
    ),
  )
  return { graph, renumbered }
}

// ##############################
// Vertex mapping
// ##############################

/** `mapped[i]` is the image of the vertex at position `i`; target identity may merge vertices. */
export function withMappedVertices<A, B>(
  state: State<A>,
  mapped: readonly B[],
  targetOrder: Order.Order<B>,
): DirectedGraph<B> {
  return fromIndexedEdges(mapped, positionEdges(state), targetOrder)
}

// ##############################
// Combination
// ##############################

export function combine<A>(
  left: DirectedGraph<A>,
  right: DirectedGraph<A>,
  addConnections: boolean,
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

  // Edges in index space: left, right shifted by `offset`, then left-to-right connections
  const offset = leftState.vertices.length
  function* edges(): Generator<readonly [number, number]> {
    yield* positionEdges(leftState)
    yield* positionEdges(rightState, offset)
    if (addConnections) {
      for (let source = 0; source < offset; source++) {
        for (let target = 0; target < rightState.vertices.length; target++) {
          yield [source, offset + target]
        }
      }
    }
  }

  // Left vertices come first, so left representatives win.
  return fromIndexedEdges<A>(
    [...leftState.vertices, ...rightState.vertices],
    edges(),
    leftState.order,
  )
}
