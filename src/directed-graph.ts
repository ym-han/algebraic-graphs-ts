/** Immutable directed topology. Comparator equality is vertex identity. */
/* oxlint-disable typescript/no-non-null-assertion -- vertices are addressed by position, and positions index arrays of the same length by construction */
import type { Order } from 'effect'
import * as Expression from './expression.js'
import { assertNever } from './internal/assert-never.js'
import { indexOf } from './internal/ordered.js'
import {
  combine,
  EdgeBuilder,
  fromPositions,
  leftToRight,
  noConnections,
  reversedGraph,
  stateOf,
  withMappedVertices,
  type DirectedGraph,
  type State,
} from './internal/topology.js'

export type { DirectedGraph } from './internal/topology.js'

// #######################################
// CONSTRUCTORS
// #######################################

// ##############################
// Primitives
// ##############################

/** Choose vertex identity once, then reuse the returned singleton constructor. */
export function vertex<A>(compare: Order.Order<A>): (value: A) => DirectedGraph<A> {
  return (value) => fromPositions(compare, [value], [[]])
}

export function empty<A>(compare: Order.Order<A>): DirectedGraph<A> {
  return fromPositions(compare, [], [])
}

// ##############################
// Composition
// ##############################

/**
 * Union both graphs, retaining left representatives when identities overlap.
 * Throws TypeError if the operands carry different comparator function objects.
 */
export function overlay<A>(left: DirectedGraph<A>, right: DirectedGraph<A>): DirectedGraph<A> {
  return combine(left, right, noConnections)
}

/**
 * Union both graphs and add every edge from a left vertex to a right vertex.
 * Throws TypeError if the operands carry different comparator function objects.
 */
export function connect<A>(left: DirectedGraph<A>, right: DirectedGraph<A>): DirectedGraph<A> {
  return combine(left, right, leftToRight)
}

// ##############################
// From vertex and edge lists
// ##############################

/** Includes every edge endpoint. Explicit vertices precede endpoints for representative selection. */
export function fromVerticesAndEdges<A>(
  vertices: Iterable<A>,
  edges: Iterable<readonly [A, A]>,
  compare: Order.Order<A>,
): DirectedGraph<A> {
  // One array of explicit vertices then edge endpoints, so one sort assigns every position
  const values = [...vertices]
  const firstEndpoint = values.length
  for (const [source, target] of edges) values.push(source, target)
  const { builder, positions } = EdgeBuilder.normalizing(values, compare)

  // Add edges; positions[i] is the position of values[i]
  for (let index = firstEndpoint; index < values.length; index += 2) {
    builder.add(positions[index]!, positions[index + 1]!)
  }
  return builder.build()
}

// #######################################
// EXPRESSION EVALUATION
// #######################################

// ##############################
// Evaluation
// ##############################

/**
 * Evaluates finite syntax without recursive calls or intermediate adjacency graphs.
 * Vertex sets are merged by size; edges are accumulated once in a shared builder.
 */
export function evaluate<A>(
  expression: Expression.Expr<A>,
  compare: Order.Order<A>,
): DirectedGraph<A> {
  // Linearize the syntax tree
  const postfix = postOrder(expression)
  // Values and the stack machine below both read `postfix`, so the k-th vertex node is `values[k]`.
  const values = postfix.flatMap((node) => (node._tag === 'Vertex' ? [node.value] : []))

  // Assign vertex positions
  const { builder, positions } = EdgeBuilder.normalizing(values, compare)

  // Run the stack machine, accumulating edges; each set holds one subexpression's vertices
  const sets: Set<number>[] = []
  let leaf = 0
  for (const node of postfix) {
    switch (node._tag) {
      case 'Empty':
        sets.push(new Set())
        break
      case 'Vertex':
        sets.push(new Set([positions[leaf++]!]))
        break
      case 'Overlay':
      case 'Connect': {
        const right = sets.pop()!
        const left = sets.pop()!
        if (node._tag === 'Connect') builder.connectAll(left, right)
        // Merge the smaller set into the larger, so each vertex moves O(log n) times, not O(n)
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

  // Build the graph
  return builder.build()
}

// ##############################
// Traversal
// ##############################

/** Nodes in post-order with leaves left to right, without recursive calls. */
function postOrder<A>(expression: Expression.Expr<A>): Expression.Expr<A>[] {
  // Visiting each node before its right then left subtree, and reversing, gives post-order.
  const reversed: Expression.Expr<A>[] = []
  const pending = [expression]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    reversed.push(node)
    switch (node._tag) {
      case 'Empty':
      case 'Vertex':
        break
      case 'Overlay':
        pending.push(node.left, node.right)
        break
      case 'Connect':
        pending.push(node.from, node.to)
        break
      default:
        return assertNever(node)
    }
  }
  return reversed.reverse()
}

// #######################################
// QUERIES
// #######################################

// ##############################
// Vertices and edges
// ##############################

export function order<A>(graph: DirectedGraph<A>): Order.Order<A> {
  return stateOf(graph).order
}

/** Vertices in comparator order; the returned array is frozen. */
export function vertexList<A>(graph: DirectedGraph<A>): readonly A[] {
  return stateOf(graph).vertices
}

/** Edges in source-then-target comparator order; the array and its tuples are frozen. */
export function edgeList<A>(graph: DirectedGraph<A>): readonly (readonly [A, A])[] {
  return stateOf(graph).getEdges()
}

export function hasVertex<A>(graph: DirectedGraph<A>, value: A): boolean {
  const state = stateOf(graph)
  return indexOf(state.vertices, value, state.order) >= 0
}

export function hasEdge<A>(graph: DirectedGraph<A>, source: A, target: A): boolean {
  return indexOf(successors(graph, source), target, order(graph)) >= 0
}

// ##############################
// Neighbours
// ##############################

const noNeighbors: readonly never[] = Object.freeze([])

/** Missing vertices have no neighbors. */
export function successors<A>(graph: DirectedGraph<A>, value: A): readonly A[] {
  const state = stateOf(graph)
  const index = indexOf(state.vertices, value, state.order)
  return index < 0 ? noNeighbors : state.getSuccessorValues()[index]!
}

/** Missing vertices have no neighbors. */
export function predecessors<A>(graph: DirectedGraph<A>, value: A): readonly A[] {
  const state = stateOf(graph)
  const index = indexOf(state.vertices, value, state.order)
  return index < 0 ? noNeighbors : state.getPredecessorValues()[index]!
}

export function sources<A>(graph: DirectedGraph<A>): readonly A[] {
  const state = stateOf(graph)
  const predecessors = state.getPredecessors()
  return Object.freeze(state.vertices.filter((_, index) => predecessors[index]!.length === 0))
}

export function sinks<A>(graph: DirectedGraph<A>): readonly A[] {
  const state = stateOf(graph)
  return Object.freeze(state.vertices.filter((_, index) => state.successors[index]!.length === 0))
}

// #######################################
// TRANSFORMATIONS
// #######################################

// ##############################
// Selection
// ##############################

/** Calls the predicate once per semantic vertex, in comparator order. */
export function induce<A>(
  graph: DirectedGraph<A>,
  predicate: (value: A) => boolean,
): DirectedGraph<A> {
  const state = stateOf(graph)
  const keep = state.vertices.map((value) => predicate(value))
  // Kept vertices stay sorted and distinct; renumber positions over them.
  const kept: number[] = []
  const renumbered: number[] = []
  for (const [position, keepIt] of keep.entries()) {
    if (keepIt) {
      renumbered[position] = kept.length
      kept.push(position)
    }
  }
  return fromPositions<A>(
    state.order,
    kept.map((position) => state.vertices[position]!),
    kept.map((position) =>
      state.successors[position]!.filter((target) => keep[target]).map(
        (target) => renumbered[target]!,
      ),
    ),
  )
}

// ##############################
// Reshaping
// ##############################

/** alga's `transpose`. Reuses `graph`'s storage rather than copying it. */
export function reverse<A>(graph: DirectedGraph<A>): DirectedGraph<A> {
  return reversedGraph(graph)
}

/**
 * alga's `gmap`. Calls the callback once per vertex, in source comparator order.
 *
 * When mapped values compare equal under `targetOrder`, the first one
 * represents the merged vertex. Merging can create cycles.
 */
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

// #######################################
// CONVERSION AND COMPARISON
// #######################################

// ##############################
// Conversion
// ##############################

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

// ##############################
// Equality
// ##############################

/** Compares exact topology after interpreting both operands under the explicit order. */
export function equals<A>(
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
  return order(graph) === compare
    ? stateOf(graph)
    : stateOf(mapVertices(graph, (value) => value, compare))
}
