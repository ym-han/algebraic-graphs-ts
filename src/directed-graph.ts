/** Immutable directed topology. Comparator equality is vertex identity. */
/* oxlint-disable typescript/no-non-null-assertion -- vertices are addressed by position, and positions index arrays of the same length by construction */
import type { Order } from 'effect'
import * as Expression from './expression.js'
import { assertNever } from './internal/assert-never.js'
import {
  combine,
  EdgeBuilder,
  fromPositions,
  indexOf,
  induced,
  leftToRight,
  noConnections,
  reversedGraph,
  sameTopology,
  stateOf,
  withVertexImages,
  type DirectedGraph,
} from './internal/topology.js'

// #######################################
// DATA STRUCTURE
// #######################################

export type { DirectedGraph } from './internal/topology.js'

export function order<A>(graph: DirectedGraph<A>): Order.Order<A> {
  return stateOf(graph).order
}

// #######################################
// BASIC GRAPH CONSTRUCTION PRIMITIVES
// #######################################

export function empty<A>(compare: Order.Order<A>): DirectedGraph<A> {
  return fromPositions(compare, [], [])
}

/** Choose vertex identity once, then reuse the returned singleton constructor. */
export function vertex<A>(compare: Order.Order<A>): (value: A) => DirectedGraph<A> {
  return (value) => fromPositions(compare, [value], [[]])
}

/**
 * Union both graphs, retaining left representatives when identities overlap.
 * Throws TypeError if the operands carry different comparator function objects.
 */
export function overlay<A>(left: DirectedGraph<A>, right: DirectedGraph<A>): DirectedGraph<A> {
  return combine(left, right, noConnections)
}

/**
 * Union both graphs and add every edge from a left vertex to a right vertex.
 * Retains left representatives when identities overlap.
 * Throws TypeError if the operands carry different comparator function objects.
 */
export function connect<A>(left: DirectedGraph<A>, right: DirectedGraph<A>): DirectedGraph<A> {
  return combine(left, right, leftToRight)
}

/**
 * Includes every edge endpoint. Retains the first representative of each identity,
 * considering explicit vertices before edge endpoints.
 */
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
  return builder.toGraph()
}

// #######################################
// RELATIONS ON GRAPHS
// #######################################

/** Compares exact topology after interpreting both operands under the explicit order. */
export function equals<A>(
  left: DirectedGraph<A>,
  right: DirectedGraph<A>,
  compare: Order.Order<A>,
): boolean {
  return sameTopology(left, right, compare)
}

// #######################################
// GRAPH PROPERTIES
// #######################################

// ##############################
// Vertex and edge membership
// ##############################

export function hasVertex<A>(graph: DirectedGraph<A>, value: A): boolean {
  const state = stateOf(graph)
  return indexOf(state.vertices, value, state.order) >= 0
}

export function hasEdge<A>(graph: DirectedGraph<A>, source: A, target: A): boolean {
  return indexOf(successors(graph, source), target, order(graph)) >= 0
}

// ##############################
// Vertex and edge lists
// ##############################

/** Vertices in comparator order; the returned array is frozen. */
export function vertexList<A>(graph: DirectedGraph<A>): readonly A[] {
  return stateOf(graph).vertices
}

/** Edges in source-then-target comparator order; the array and its tuples are frozen. */
export function edgeList<A>(graph: DirectedGraph<A>): readonly (readonly [A, A])[] {
  return stateOf(graph).getEdges()
}

// ##############################
// Neighbours
// ##############################

const noNeighbors: readonly never[] = Object.freeze([])

/** Successors in comparator order. Missing vertices have no neighbors. */
export function successors<A>(graph: DirectedGraph<A>, value: A): readonly A[] {
  const state = stateOf(graph)
  const index = indexOf(state.vertices, value, state.order)
  return index < 0 ? noNeighbors : state.getSuccessorValues()[index]!
}

/** Predecessors in comparator order. Missing vertices have no neighbors. */
export function predecessors<A>(graph: DirectedGraph<A>, value: A): readonly A[] {
  const state = stateOf(graph)
  const index = indexOf(state.vertices, value, state.order)
  return index < 0 ? noNeighbors : state.getPredecessorValues()[index]!
}

/** Vertices with no incoming edges, in comparator order. */
export function sources<A>(graph: DirectedGraph<A>): readonly A[] {
  const state = stateOf(graph)
  const predecessors = state.getPredecessors()
  return Object.freeze(state.vertices.filter((_, index) => predecessors[index]!.length === 0))
}

/** Vertices with no outgoing edges, in comparator order. */
export function sinks<A>(graph: DirectedGraph<A>): readonly A[] {
  const state = stateOf(graph)
  return Object.freeze(state.vertices.filter((_, index) => state.successors[index]!.length === 0))
}

// #######################################
// GRAPH TRANSFORMATION
// #######################################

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
  return withVertexImages(
    graph,
    vertexList(graph).map((value) => mapVertex(value)),
    targetOrder,
  )
}

/** Calls the predicate once per semantic vertex, in comparator order. */
export function induce<A>(
  graph: DirectedGraph<A>,
  predicate: (value: A) => boolean,
): DirectedGraph<A> {
  return induced(graph, predicate)
}

// #######################################
// CONVERSION BETWEEN EXPRESSIONS AND GRAPHS
// #######################################

// ##############################
// From expressions
// ##############################

/**
 * Evaluates finite syntax without recursive calls or intermediate adjacency graphs.
 * Retains the leftmost vertex occurrence of each identity.
 * Vertex sets are merged by size; edges are accumulated once in a shared builder.
 */
export function evaluate<A>(
  expression: Expression.Expr<A>,
  compare: Order.Order<A>,
): DirectedGraph<A> {
  // ### Linearize the syntax tree ###
  const postfix = postOrder(expression)
  // Values and the stack machine below both read `postfix`, so the k-th vertex node is `values[k]`.
  const values = postfix.flatMap((node) => (node._tag === 'Vertex' ? [node.value] : []))

  // ### Assign vertex positions ###
  const { builder, positions } = EdgeBuilder.normalizing(values, compare)

  // ### Evaluate the postfix expression ###
  // The stack holds vertex sets for subexpressions. The builder accumulates edges.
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

  return builder.toGraph()
}

// ####################
// Expression traversal
// ####################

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

// ##############################
// To expressions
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
