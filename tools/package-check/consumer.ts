import assert from 'node:assert/strict'
import { Effect, Graph, Option, Order, Result } from 'effect'
import { Algebra, DirectedAcyclicGraph, DirectedGraph, Expr } from 'algebraic-graphs-ts'
import * as AlgebraSubpath from 'algebraic-graphs-ts/algebra'
import * as ExprSubpath from 'algebraic-graphs-ts/expression'
import * as GraphSubpath from 'algebraic-graphs-ts/directed-graph'
import * as DagSubpath from 'algebraic-graphs-ts/directed-acyclic-graph'
import { fromDirectedGraph } from 'algebraic-graphs-ts/effect-graph'

assert.equal(Algebra, AlgebraSubpath satisfies typeof Algebra)
assert.equal(Expr, ExprSubpath satisfies typeof Expr)
assert.equal(DirectedGraph, GraphSubpath satisfies typeof DirectedGraph)
assert.equal(DirectedAcyclicGraph, DagSubpath satisfies typeof DirectedAcyclicGraph)

// Use a path whose construction order differs from its comparator order.
const expression = Algebra.path(Expr.algebra<number>(), [3, 1, 2])
const graph = DirectedGraph.evaluate(
  expression,
  Order.Number,
) satisfies GraphSubpath.DirectedGraph<number>
assert.deepEqual(DirectedGraph.vertexList(graph), [1, 2, 3])
assert.deepEqual(DirectedGraph.edgeList(graph), [
  [1, 2],
  [3, 1],
])

const dag = Result.getOrThrow(
  DirectedAcyclicGraph.make(graph),
) satisfies DagSubpath.DirectedAcyclicGraph<number>
assert.deepEqual(DirectedAcyclicGraph.topologicalOrder(dag), [3, 1, 2])

const cyclic = graph.overlay(DirectedGraph.evaluate(Expr.edge(2, 3), Order.Number))
const validation = DirectedAcyclicGraph.make(cyclic)
assert(Result.isFailure(validation))
assert.deepEqual(validation.failure, { _tag: 'CycleDetected', cycle: [1, 2, 3] })

const mapped = await Effect.runPromise(
  DirectedAcyclicGraph.mapVerticesEffect(dag, (value) => Effect.succeed(`v${value}`), Order.String),
)
assert.deepEqual(DirectedAcyclicGraph.topologicalOrder(mapped), ['v3', 'v1', 'v2'])

// The effect-graph bridge is only offered at its subpath.
assert(!('fromDirectedGraph' in (await import('algebraic-graphs-ts'))))
const converted = fromDirectedGraph(graph)
assert.deepEqual(
  [...Graph.indices(Graph.topo(converted.graph))].map((index) =>
    Graph.getNode(converted.graph, index),
  ),
  [3, 1, 2].map(Option.some),
)
assert.deepEqual(converted.nodeIndex(3), Option.some(2))

function checkPublicTypes() {
  // @ts-expect-error Inferred vertex types are preserved in the public declarations.
  const wrongVertexType: DirectedGraph.DirectedGraph<string> = graph
  // @ts-expect-error Only graph constructors can supply the opaque identity marker.
  const forged: DirectedGraph.DirectedGraph<number> = {
    overlay: graph.overlay,
    connect: graph.connect,
  }
  // @ts-expect-error An ordinary directed graph must be validated to become a DAG.
  const unchecked: DirectedAcyclicGraph.DirectedAcyclicGraph<number> = graph
  return [wrongVertexType, forged, unchecked]
}
void checkPublicTypes

await assert.rejects(
  // @ts-expect-error Private implementation modules are excluded by the package exports.
  () => import('algebraic-graphs-ts/dist/internal/topology.js'),
  { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' },
)
