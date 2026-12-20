/** The independent set-based model and the expectations that compare the library against it. */
import { Array as Arr, Order, Result } from 'effect'
import { assert, expect } from 'vitest'
import type * as Algebra from '../algebra.js'
import * as Dag from '../directed-acyclic-graph.js'
import * as Expr from '../expression.js'
import * as Graph from '../directed-graph.js'

// #######################################
// ADAPTERS TO THE LIBRARY
// #######################################

export const directAlgebra = <A>(
  order: Order.Order<A>,
): Algebra.Algebra<A, Graph.DirectedGraph<A>> => ({
  empty: () => Graph.empty(order),
  vertex: Graph.vertex(order),
  overlay: (left, right) => left.overlay(right),
  connect: (left, right) => left.connect(right),
})
export const direct = directAlgebra(Order.Number)

export const evaluate = (node: Expr.Expr<number>) => Graph.evaluate(node, Order.Number)
export const fromRelation = (value: Relation) =>
  Graph.fromVerticesAndEdges(value.vertices, value.edges, Order.Number)

// Under a keyed identity, the model works on keys: labels with equal keys denote one vertex.
export function topology<A>(graph: Graph.DirectedGraph<A>): {
  vertices: readonly A[]
  edges: readonly (readonly [A, A])[]
}
export function topology<A, K>(
  graph: Graph.DirectedGraph<A>,
  key: (value: A) => K,
): { vertices: K[]; edges: [K, K][] }
export function topology<A>(graph: Graph.DirectedGraph<A>, key?: (value: A) => unknown) {
  if (key === undefined) return { vertices: Graph.vertexList(graph), edges: Graph.edgeList(graph) }
  return {
    vertices: Graph.vertexList(graph).map(key),
    edges: Graph.edgeList(graph).map(([source, target]) => [key(source), key(target)]),
  }
}

// #######################################
// SET-BASED MODEL
// #######################################

// ##############################
// Relations
// ##############################

export type Relation = { vertices: number[]; edges: [number, number][] }

// Independent finite-set model: no production folds, graph equality or adjacency helpers.
export function relation(
  vertices: readonly number[],
  edges: ReadonlyArray<readonly [number, number]>,
): Relation {
  return {
    vertices: [...new Set([...vertices, ...edges.flat()])].sort((a, b) => a - b),
    edges: edges
      .filter(([a, b], index) => edges.findIndex(([x, y]) => a === x && b === y) === index)
      .map(([a, b]): [number, number] => [a, b])
      .sort(([a, b], [x, y]) => a - x || b - y),
  }
}

export function meaning(
  node: Expr.Expr<number>,
  substitute = (value: number): Expr.Expr<number> => Expr.vertex(value),
): Relation {
  function visit(current: Expr.Expr<number>, replace: boolean): Relation {
    switch (current._tag) {
      case 'Empty':
        return relation([], [])
      case 'Vertex':
        return replace ? visit(substitute(current.value), false) : relation([current.value], [])
      case 'Overlay': {
        const left = visit(current.left, replace)
        const right = visit(current.right, replace)
        return relation([...left.vertices, ...right.vertices], [...left.edges, ...right.edges])
      }
      case 'Connect': {
        const left = visit(current.from, replace)
        const right = visit(current.to, replace)
        return relation(
          [...left.vertices, ...right.vertices],
          [
            ...left.edges,
            ...right.edges,
            ...left.vertices.flatMap((source) =>
              right.vertices.map((target): [number, number] => [source, target]),
            ),
          ],
        )
      }
    }
  }
  return visit(node, true)
}

export const mappedRelation = (graph: Relation, image: (value: number) => number) =>
  relation(
    graph.vertices.map((value) => image(value)),
    graph.edges.map(([source, target]) => [image(source), image(target)]),
  )

// ##############################
// Syntax occurrences
// ##############################

// Vertex occurrences in left-to-right syntax order, which decides representatives.
export function occurrences<A>(node: Expr.Expr<A>): A[] {
  switch (node._tag) {
    case 'Empty':
      return []
    case 'Vertex':
      return [node.value]
    case 'Overlay':
      return [...occurrences(node.left), ...occurrences(node.right)]
    case 'Connect':
      return [...occurrences(node.from), ...occurrences(node.to)]
  }
}

// The model's representative for each key: the first value in encounter order.
export function representatives<A, K>(values: Iterable<A>, key: (value: A) => K): Map<K, A> {
  const first = new Map<K, A>()
  for (const value of values) if (!first.has(key(value))) first.set(key(value), value)
  return first
}

// ##############################
// Acyclicity and topological order
// ##############################

/** The first item satisfying `predicate`; fails the test, rather than yielding undefined, if none. */
export function findOrFail<A>(
  items: readonly A[],
  predicate: (item: A) => boolean,
  missing: string,
): A {
  const index = items.findIndex(predicate)
  assert(index >= 0, missing)
  return Arr.getUnsafe(items, index)
}

// Reachability closure, independent of the library's DFS and the existing permutation oracle.
function isAcyclic(graph: Relation): boolean {
  const reach = graph.vertices.map((source) =>
    graph.vertices.map((target) => graph.edges.some(([a, b]) => a === source && b === target)),
  )
  for (const [via, viaRow] of reach.entries()) {
    for (const row of reach) {
      if (!row[via]) continue
      for (const [target, reachable] of viaRow.entries()) {
        if (reachable) row[target] = true
      }
    }
  }
  return reach.every((row, index) => !row[index])
}

/** Repeatedly place the smallest vertex whose predecessors are all placed. */
function smallestOrder({ vertices, edges }: Relation): number[] {
  const placed: number[] = []
  const unplaced = [...vertices]
  while (unplaced.length > 0) {
    const index = unplaced.findIndex((value) =>
      edges.every(([source, target]) => target !== value || placed.includes(source)),
    )
    placed.push(...unplaced.splice(index, 1))
  }
  return placed
}

// #######################################
// TAGGED VERTICES
// #######################################

// Each occurrence is a distinct object, so representatives are checked by reference;
// `occurrence` only makes shrunk counterexamples readable.
export type Tagged = { id: number; occurrence: number }
export const byId = Order.mapInput(Order.Number, (value: { id: number }) => value.id)

export function expectRepresentatives(values: Iterable<Tagged>, first: Map<number, Tagged>) {
  for (const value of values) expect(value).toBe(first.get(value.id))
}

// A merged target vertex is the image of the first source vertex in comparator order.
export function expectFirstSources(
  targets: Iterable<{ id: number; source: Tagged }>,
  sources: readonly Tagged[],
  image: (id: number) => number,
) {
  const first = representatives(sources, ({ id }) => image(id))
  for (const target of targets) expect(target.source).toBe(first.get(target.id))
}

// Run an operation with a recording callback that must see each vertex once, in comparator order.
export function expectCallsInOrder<B, R>(
  vertices: readonly Tagged[],
  callback: (value: Tagged) => B,
  run: (callback: (value: Tagged) => B) => R,
): R {
  const calls: Tagged[] = []
  const result = run((value) => {
    calls.push(value)
    return callback(value)
  })
  expect(calls).toHaveLength(vertices.length)
  calls.forEach((value, index) => expect(value).toBe(vertices[index]))
  return result
}

// #######################################
// EXPECTATIONS
// #######################################

export function expectQueries(graph: Graph.DirectedGraph<number>, expected: Relation) {
  expect(topology(graph)).toEqual(expected)
  for (const value of [...expected.vertices, 100]) {
    expect(Graph.hasVertex(graph, value)).toBe(expected.vertices.includes(value))
    expect(Graph.successors(graph, value)).toEqual(
      expected.edges.filter(([source]) => source === value).map(([, target]) => target),
    )
    expect(Graph.predecessors(graph, value)).toEqual(
      expected.edges.filter(([, target]) => target === value).map(([source]) => source),
    )
    for (const target of [...expected.vertices, 100]) {
      expect(Graph.hasEdge(graph, value, target)).toBe(
        expected.edges.some(([a, b]) => a === value && b === target),
      )
    }
  }
}

const identity = (value: number) => value
export function expectDagResult(
  result: Result.Result<Dag.DirectedAcyclicGraph<number>, Dag.CycleDetected<number>>,
  expected: Relation,
  key = identity,
) {
  expectTopologicalSortResult(Result.map(result, Dag.topologicalOrder), expected, key)
  if (Result.isSuccess(result)) {
    expect(topology(Dag.toDirected(result.success), key)).toEqual(expected)
    expect(Dag.sources(result.success).map(key)).toEqual(
      expected.vertices.filter((value) => !expected.edges.some(([, target]) => target === value)),
    )
    expect(Dag.sinks(result.success).map(key)).toEqual(
      expected.vertices.filter((value) => !expected.edges.some(([source]) => source === value)),
    )
  }
}

/** A simple cycle, closed by its last-to-first edge, starting at its smallest vertex. */
function expectSimpleCycle(failure: Dag.CycleDetected<number>, expected: Relation, key = identity) {
  expect(failure._tag).toBe('CycleDetected')
  const cycle = failure.cycle.map(key)
  expect(new Set(cycle).size).toBe(cycle.length)
  expect(cycle[0]).toBe(Math.min(...cycle))
  for (const [index, source] of cycle.entries()) {
    const target = cycle[(index + 1) % cycle.length]
    expect(expected.edges.some(([a, b]) => a === source && b === target)).toBe(true)
  }
}

/**
 * `result` succeeds exactly when `expected` is acyclic, with its smallest topological order;
 * otherwise it fails with a simple cycle as checked by `expectSimpleCycle`.
 */
export function expectTopologicalSortResult(
  result: Result.Result<ReadonlyArray<number>, Dag.CycleDetected<number>>,
  expected: Relation,
  key = identity,
) {
  expect(Result.isSuccess(result)).toBe(isAcyclic(expected))
  if (Result.isSuccess(result)) expect(result.success.map(key)).toEqual(smallestOrder(expected))
  else expectSimpleCycle(result.failure, expected, key)
}
