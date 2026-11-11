/** Immutable directed topology. Comparator equality is vertex identity. */
import type { Order } from 'effect'
import { match } from 'ts-pattern'
import * as Expression from './expression.js'
import { assertNever } from './internal/assert-never.js'
import { indexOf } from './internal/ordered.js'
import {
  combine,
  fromIndexedEdges,
  fromOutgoing,
  fromPositions,
  induced,
  normalize,
  stateOf,
  withMappedVertices,
  type DirectedGraph,
} from './internal/topology.js'

export type { DirectedGraph } from './internal/topology.js'

/** Includes every edge endpoint. Explicit vertices precede endpoints for representative selection. */
export function fromVerticesAndEdges<A>(
  vertices: Iterable<A>,
  edges: Iterable<readonly [A, A]>,
  compare: Order.Order<A>,
): DirectedGraph<A> {
  const values = [...vertices]
  const pairs: (readonly [number, number])[] = []
  for (const [source, target] of edges) {
    pairs.push([values.length, values.length + 1])
    values.push(source, target)
  }
  return fromIndexedEdges(values, pairs, compare)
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
  const { vertices, positions } = normalize(values, compare)
  const outgoing = vertices.map(() => new Set<number>())
  // Both passes visit vertex leaves left to right, so the k-th leaf here is `values[k]`.
  let leaf = 0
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
        sets.push(new Set([positions[leaf++]!]))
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
  return fromOutgoing(compare, vertices, outgoing)
}

export function order<A>(graph: DirectedGraph<A>): Order.Order<A> {
  return stateOf(graph).order
}

/** Vertices in comparator order; the returned array is frozen. */
export function vertexList<A>(graph: DirectedGraph<A>): readonly A[] {
  return stateOf(graph).vertices
}

/** Edges in source-then-target comparator order; the array and its tuples are frozen. */
export function edgeList<A>(graph: DirectedGraph<A>): readonly (readonly [A, A])[] {
  return stateOf(graph).edges
}

export function hasVertex<A>(graph: DirectedGraph<A>, value: A): boolean {
  const state = stateOf(graph)
  return indexOf(state.vertices, value, state.order) >= 0
}

export function hasEdge<A>(graph: DirectedGraph<A>, source: A, target: A): boolean {
  return indexOf(successors(graph, source), target, order(graph)) >= 0
}

const noNeighbors: readonly never[] = Object.freeze([])

/** Missing vertices have no neighbors. */
export function successors<A>(graph: DirectedGraph<A>, value: A): readonly A[] {
  const state = stateOf(graph)
  const index = indexOf(state.vertices, value, state.order)
  return index < 0 ? noNeighbors : state.successorValues[index]!
}

/** Missing vertices have no neighbors. */
export function predecessors<A>(graph: DirectedGraph<A>, value: A): readonly A[] {
  const state = stateOf(graph)
  const index = indexOf(state.vertices, value, state.order)
  return index < 0 ? noNeighbors : state.predecessorValues[index]!
}

export function sources<A>(graph: DirectedGraph<A>): readonly A[] {
  const state = stateOf(graph)
  return Object.freeze(state.vertices.filter((_, index) => state.predecessors[index]!.length === 0))
}

export function sinks<A>(graph: DirectedGraph<A>): readonly A[] {
  const state = stateOf(graph)
  return Object.freeze(state.vertices.filter((_, index) => state.successors[index]!.length === 0))
}

/** Calls the predicate once per semantic vertex, in comparator order. */
export function induce<A>(
  graph: DirectedGraph<A>,
  predicate: (value: A) => boolean,
): DirectedGraph<A> {
  const state = stateOf(graph)
  return induced(
    state,
    state.vertices.map((value) => predicate(value)),
  ).graph
}

export function reverse<A>(graph: DirectedGraph<A>): DirectedGraph<A> {
  const state = stateOf(graph)
  return fromPositions(state.order, state.vertices, state.predecessors)
}

/** Calls the callback once per semantic vertex; target identity may merge vertices and create cycles. */
export function mapVertices<A, B>(
  graph: DirectedGraph<A>,
  mapVertex: (value: A) => B,
  targetOrder: Order.Order<B>,
): DirectedGraph<B> {
  const state = stateOf(graph)
  return withMappedVertices(
    state,
    state.vertices.map((value) => mapVertex(value)),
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
  return (value) => fromPositions(compare, [value], [[]])
}

export function empty<A>(compare: Order.Order<A>): DirectedGraph<A> {
  return fromPositions(compare, [], [])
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

/** Compares exact topology after interpreting both operands under the explicit order. */
export function equals<A>(
  left: DirectedGraph<A>,
  right: DirectedGraph<A>,
  compare: Order.Order<A>,
): boolean {
  const normalizedLeft = stateOf(mapVertices(left, (value) => value, compare))
  const normalizedRight = stateOf(mapVertices(right, (value) => value, compare))
  // With aligned vertex lists, equal successor positions mean equal edges.
  return (
    normalizedLeft.vertices.length === normalizedRight.vertices.length &&
    normalizedLeft.vertices.every(
      (value, index) => compare(value, normalizedRight.vertices[index]!) === 0,
    ) &&
    normalizedLeft.successors.every((targets, index) => {
      const other = normalizedRight.successors[index]!
      return targets.length === other.length && targets.every((target, at) => target === other[at])
    })
  )
}
