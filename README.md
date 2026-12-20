# algebraic-graphs-ts

Partial TypeScript port of [alga](https://github.com/snowleopard/alga), a library (really, a formalism) for constructing and manipulating graphs in a way that's type-safe and 'correct by construction'.
Currently requires Effect 4, though I plan to make it possible to use this without Effect eventually.

## Example

How can we make a graph like this?

```mermaid
flowchart LR
    start["start"] --> left["left"]
    start --> right["right"]
    left --> finish["finish"]
    right --> finish
```

```ts
import { Effect, Order } from 'effect'
import { DirectedAcyclicGraph, DirectedGraph } from 'algebraic-graphs-ts'

// Choose the comparison rule once by partially applying the vertex constructor.
const vertex = DirectedGraph.vertex(Order.String)
const left = vertex('start')
  .connect(vertex('left'))
  .overlay(vertex('left').connect(vertex('finish')))
const right = vertex('start')
  .connect(vertex('right'))
  .overlay(vertex('right').connect(vertex('finish')))
const graph = left.overlay(right)

DirectedGraph.successors(graph, 'start') // ['left', 'right']

const program = Effect.gen(function* () {
  const dag = yield* Effect.fromResult(DirectedAcyclicGraph.make(graph))
  return {
    sources: DirectedAcyclicGraph.sources(dag),
    sinks: DirectedAcyclicGraph.sinks(dag),
    ordered: DirectedAcyclicGraph.topologicalOrder(dag),
  }
})
```

Think of `overlay` as a `+`, and `connect` as a `*`; `connect` adds an edge
from every vertex on the left to every vertex on the right,
so `a.connect(b).connect(c)` includes a direct edge from `a` to `c`.

## Vertex identity

An Effect `Order.Order<A>` determines vertex identity. Two values denote the same vertex when it returns zero. See the [vertex identity guide](docs/vertex-identity.md) for composition, branding, and changing the order.

## Directed acyclic graphs

A `DirectedAcyclicGraph` wraps a `DirectedGraph` checked to have no cycles; `toDirected` gives you the graph. It is a separate type because combining two acyclic graphs can create a cycle, so it has no `overlay` or `connect`.

Compose directed graphs, then call `DirectedAcyclicGraph.make` to validate the result. If validation fails, the error contains one simple cycle, starting at its smallest vertex and closed by the edge from its last vertex back to the first; a self-loop is `[a]`.

`DirectedAcyclicGraph.topologicalOrder` returns the smallest topological order under the graph's comparator, so equal graphs give equal orders. It is computed on first use.

To get that order from a graph in one step, without keeping a `DirectedAcyclicGraph`, call `DirectedAcyclicGraph.topologicalSort(graph)`; it returns the order or the cycle.

## Performance notes

Each fluent operation builds a new immutable graph. For large constructions, build an `Expr` and call `DirectedGraph.evaluate(expression, order)` to accumulate edges without building intermediate graphs.
`reverse` and `induce` reuse the existing vertex order rather than re-sorting.

Evaluation still examines every left-to-right vertex pair at each `connect`. Joining two disjoint sets of `n` vertices adds `n²` edges. For data already in vertex and edge lists, use `DirectedGraph.fromVerticesAndEdges`.

## Scope

Undirected graphs, path enumeration, serialization and edge labels are later work.

## Contributing

See [Development](docs/development.md).
