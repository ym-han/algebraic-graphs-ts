/** Immutable directed topology. Comparator equality is vertex identity. */
import type { Order } from 'effect'
import { match } from 'ts-pattern'
import * as Expression from './expression.js'
import { assertNever } from './internal/assert-never.js'
import { indexOf } from './internal/ordered.js'

declare const DirectedGraphTypeId: unique symbol

/** Payloads and their comparison behavior must remain stable for this value's lifetime. */
export interface DirectedGraph<A> {
  readonly [DirectedGraphTypeId]: (value: A) => A
  /** Union topology. Both graphs must carry the same comparator function. */
  overlay(other: DirectedGraph<A>): DirectedGraph<A>
  /** Add every left-to-right edge. Both graphs must carry the same comparator function. */
  connect(other: DirectedGraph<A>): DirectedGraph<A>
}

interface State<A> {
  readonly order: Order.Order<A>
  readonly vertices: readonly A[]
  readonly edges: readonly (readonly [A, A])[]
  readonly successors: readonly (readonly A[])[]
  readonly predecessors: readonly (readonly A[])[]
}

class GraphValue<A> implements DirectedGraph<A> {
  declare readonly [DirectedGraphTypeId]: (value: A) => A
  readonly #state: State<A>

  constructor(state: State<A>) {
    this.#state = state
    Object.freeze(this)
  }

  overlay(other: DirectedGraph<A>): DirectedGraph<A> {
    return overlay(this, other)
  }

  connect(other: DirectedGraph<A>): DirectedGraph<A> {
    return connect(this, other)
  }

  static state<A>(graph: DirectedGraph<A>): State<A> {
    return (graph as GraphValue<A>).#state
  }
}

function normalize<A>(values: A[], compare: Order.Order<A>): A[] {
  // Stable sorting retains the first encountered representative of each identity.
  // Wrap values so native sort does not special-case undefined vertices.
  const sorted = values
    .map((value) => ({ value }))
    .sort((left, right) => compare(left.value, right.value))
  const unique: A[] = []
  for (const { value } of sorted) {
    if (unique.length === 0 || compare(unique[unique.length - 1]!, value) !== 0) {
      unique.push(value)
    }
  }
  return unique
}

function finish<A>(
  vertices: A[],
  outgoing: Set<number>[],
  compare: Order.Order<A>,
): DirectedGraph<A> {
  const successors: A[][] = vertices.map(() => [])
  const predecessors: A[][] = vertices.map(() => [])
  const edges: (readonly [A, A])[] = []
  for (let source = 0; source < vertices.length; source++) {
    for (const target of [...outgoing[source]!].sort(
      (leftIndex, rightIndex) => leftIndex - rightIndex,
    )) {
      successors[source]!.push(vertices[target]!)
      predecessors[target]!.push(vertices[source]!)
      edges.push(Object.freeze([vertices[source]!, vertices[target]!] as const))
    }
  }
  return new GraphValue(
    Object.freeze({
      order: compare,
      vertices: Object.freeze(vertices),
      edges: Object.freeze(edges),
      successors: Object.freeze(successors.map((values) => Object.freeze(values))),
      predecessors: Object.freeze(predecessors.map((values) => Object.freeze(values))),
    }),
  )
}

/** Includes every edge endpoint. Explicit vertices precede endpoints for representative selection. */
export function fromVerticesAndEdges<A>(
  vertices: Iterable<A>,
  edges: Iterable<readonly [A, A]>,
  compare: Order.Order<A>,
): DirectedGraph<A> {
  const values = [...vertices]
  const pairs: (readonly [A, A])[] = []
  for (const [source, target] of edges) {
    values.push(source, target)
    pairs.push([source, target])
  }
  const unique = normalize(values, compare)
  const outgoing = unique.map(() => new Set<number>())
  for (const [source, target] of pairs) {
    outgoing[indexOf(unique, source, compare)]!.add(indexOf(unique, target, compare))
  }
  return finish(unique, outgoing, compare)
}

/**
 * Evaluates finite syntax without recursive calls or intermediate adjacency graphs.
 * Vertex sets are merged by size; edges are accumulated once in a shared builder.
 */
export function evaluate<A>(
  expression: Expression.Expr<A>,
  compare: Order.Order<A>,
): DirectedGraph<A> {
  const values: A[] = []
  const pending = [expression]
  while (pending.length > 0) {
    const node = pending.pop()!
    switch (node._tag) {
      case 'Empty':
        break
      case 'Vertex':
        values.push(node.value)
        break
      case 'Overlay':
        pending.push(node.right, node.left)
        break
      case 'Connect':
        pending.push(node.to, node.from)
        break
      default:
        return assertNever(node)
    }
  }
  const vertices = normalize(values, compare)
  const outgoing = vertices.map(() => new Set<number>())
  const frames: { node: Expression.Expr<A>; visited: boolean }[] = [
    { node: expression, visited: false },
  ]
  const sets: Set<number>[] = []
  while (frames.length > 0) {
    const { node, visited } = frames.pop()!
    switch (node._tag) {
      case 'Empty':
        sets.push(new Set())
        break
      case 'Vertex':
        sets.push(new Set([indexOf(vertices, node.value, compare)]))
        break
      case 'Overlay':
      case 'Connect': {
        if (!visited) {
          const { right, left } = match(node)
            .with({ _tag: 'Overlay' }, (overlay) => ({ right: overlay.right, left: overlay.left }))
            .with({ _tag: 'Connect' }, (connect) => ({ right: connect.to, left: connect.from }))
            .exhaustive()
          frames.push(
            { node, visited: true },
            { node: right, visited: false },
            { node: left, visited: false },
          )
          break
        }
        const right = sets.pop()!
        const left = sets.pop()!
        match(node)
          .with({ _tag: 'Overlay' }, () => undefined)
          .with({ _tag: 'Connect' }, () => {
            for (const source of left) {
              for (const target of right) outgoing[source]!.add(target)
            }
          })
          .exhaustive()
        const larger = left.size >= right.size ? left : right
        const smaller = larger === left ? right : left
        for (const vertex of smaller) larger.add(vertex)
        sets.push(larger)
        break
      }
      default:
        return assertNever(node)
    }
  }
  return finish(vertices, outgoing, compare)
}

export function order<A>(graph: DirectedGraph<A>): Order.Order<A> {
  return GraphValue.state(graph).order
}

/** Vertices in comparator order; the returned array is frozen. */
export function vertexList<A>(graph: DirectedGraph<A>): readonly A[] {
  return GraphValue.state(graph).vertices
}

/** Edges in source-then-target comparator order; the array and its tuples are frozen. */
export function edgeList<A>(graph: DirectedGraph<A>): readonly (readonly [A, A])[] {
  return GraphValue.state(graph).edges
}

export function hasVertex<A>(graph: DirectedGraph<A>, value: A): boolean {
  const state = GraphValue.state(graph)
  return indexOf(state.vertices, value, state.order) >= 0
}

export function hasEdge<A>(graph: DirectedGraph<A>, source: A, target: A): boolean {
  return indexOf(successors(graph, source), target, order(graph)) >= 0
}

const noNeighbors: readonly never[] = Object.freeze([])

/** Missing vertices have no neighbors. */
export function successors<A>(graph: DirectedGraph<A>, value: A): readonly A[] {
  const state = GraphValue.state(graph)
  const index = indexOf(state.vertices, value, state.order)
  return index < 0 ? noNeighbors : state.successors[index]!
}

/** Missing vertices have no neighbors. */
export function predecessors<A>(graph: DirectedGraph<A>, value: A): readonly A[] {
  const state = GraphValue.state(graph)
  const index = indexOf(state.vertices, value, state.order)
  return index < 0 ? noNeighbors : state.predecessors[index]!
}

export function sources<A>(graph: DirectedGraph<A>): readonly A[] {
  const state = GraphValue.state(graph)
  return Object.freeze(state.vertices.filter((_, index) => state.predecessors[index]!.length === 0))
}

export function sinks<A>(graph: DirectedGraph<A>): readonly A[] {
  const state = GraphValue.state(graph)
  return Object.freeze(state.vertices.filter((_, index) => state.successors[index]!.length === 0))
}

/** Calls the predicate once per semantic vertex, in comparator order. */
export function induce<A>(
  graph: DirectedGraph<A>,
  predicate: (value: A) => boolean,
): DirectedGraph<A> {
  const state = GraphValue.state(graph)
  const keep = state.vertices.map((value) => predicate(value))
  return fromVerticesAndEdges(
    state.vertices.filter((_, index) => keep[index]),
    state.edges.filter(
      ([source, target]) =>
        keep[indexOf(state.vertices, source, state.order)] &&
        keep[indexOf(state.vertices, target, state.order)],
    ),
    state.order,
  )
}

export function reverse<A>(graph: DirectedGraph<A>): DirectedGraph<A> {
  return fromVerticesAndEdges(
    vertexList(graph),
    edgeList(graph).map(([source, target]) => [target, source] as const),
    order(graph),
  )
}

/** Calls the callback once per semantic vertex; target identity may merge vertices and create cycles. */
export function mapVertices<A, B>(
  graph: DirectedGraph<A>,
  mapVertex: (value: A) => B,
  targetOrder: Order.Order<B>,
): DirectedGraph<B> {
  const state = GraphValue.state(graph)
  const mapped = state.vertices.map((value) => mapVertex(value))
  return fromVerticesAndEdges(
    mapped,
    state.edges.map(
      ([source, target]) =>
        [
          mapped[indexOf(state.vertices, source, state.order)]!,
          mapped[indexOf(state.vertices, target, state.order)]!,
        ] as const,
    ),
    targetOrder,
  )
}

/** Reconstructs topology, not the original construction history. */
export function toExpression<A>(graph: DirectedGraph<A>): Expression.Expr<A> {
  let result = Expression.empty<A>()
  for (const value of vertexList(graph))
    result = Expression.overlay(result, Expression.vertex(value))
  for (const [source, target] of edgeList(graph)) {
    result = Expression.overlay(
      result,
      Expression.connect(Expression.vertex(source), Expression.vertex(target)),
    )
  }
  return result
}

/** Choose vertex identity once, then reuse the returned singleton constructor. */
export function vertex<A>(compare: Order.Order<A>): (value: A) => DirectedGraph<A> {
  return (value) => fromVerticesAndEdges([value], [], compare)
}

export function empty<A>(compare: Order.Order<A>): DirectedGraph<A> {
  return fromVerticesAndEdges([], [], compare)
}

/**
 * Union both graphs, retaining left representatives when identities overlap.
 * Throws TypeError if the operands carry different comparator function objects.
 */
export function overlay<A>(left: DirectedGraph<A>, right: DirectedGraph<A>): DirectedGraph<A> {
  return combine(left, right, false)
}

/**
 * Union both graphs and add every edge from a left vertex to a right vertex.
 * Throws TypeError if the operands carry different comparator function objects.
 */
export function connect<A>(left: DirectedGraph<A>, right: DirectedGraph<A>): DirectedGraph<A> {
  return combine(left, right, true)
}

function combine<A>(
  left: DirectedGraph<A>,
  right: DirectedGraph<A>,
  addConnections: boolean,
): DirectedGraph<A> {
  const compare = order(left)
  // Function identity is checkable; equivalence of arbitrary comparators is not. A per-constructor
  // type tag (as in Haskell's ST) could reject mixing statically, but it would add a type
  // parameter to every graph and forbid combining graphs from separately created constructors
  // that share an order, so branded vertex types plus this check were preferred.
  if (compare !== order(right)) {
    throw new TypeError('Graph composition requires the same Order function on both operands')
  }
  function* edges(): Generator<readonly [A, A]> {
    yield* edgeList(left)
    yield* edgeList(right)
    if (addConnections) {
      for (const source of vertexList(left)) {
        for (const target of vertexList(right)) yield [source, target]
      }
    }
  }
  return fromVerticesAndEdges([...vertexList(left), ...vertexList(right)], edges(), compare)
}

/** Compares exact topology after interpreting both operands under the explicit order. */
export function equals<A>(
  left: DirectedGraph<A>,
  right: DirectedGraph<A>,
  compare: Order.Order<A>,
): boolean {
  const normalizedLeft = fromVerticesAndEdges(vertexList(left), edgeList(left), compare)
  const normalizedRight = fromVerticesAndEdges(vertexList(right), edgeList(right), compare)
  const leftVertices = vertexList(normalizedLeft)
  const rightVertices = vertexList(normalizedRight)
  const leftEdges = edgeList(normalizedLeft)
  const rightEdges = edgeList(normalizedRight)
  return (
    leftVertices.length === rightVertices.length &&
    leftEdges.length === rightEdges.length &&
    leftVertices.every((value, index) => compare(value, rightVertices[index]!) === 0) &&
    leftEdges.every(([source, target], index) => {
      const other = rightEdges[index]!
      return compare(source, other[0]) === 0 && compare(target, other[1]) === 0
    })
  )
}
