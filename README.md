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

Every `overlay` or `connect` returns a new immutable graph, so growing a graph one piece at a time copies it on every step, which is quadratic overall:

```ts
import { Order } from 'effect'
import { DirectedGraph, Expr } from 'algebraic-graphs-ts'

const vertex = DirectedGraph.vertex(Order.Number)
const ids = Array.from({ length: 5000 }, (_, i) => i)

// Slow: copies the graph 4,999 times
let graph = DirectedGraph.empty(Order.Number)
for (const i of ids.slice(1)) graph = graph.overlay(vertex(i - 1).connect(vertex(i)))

// Fast: builds once from lists
DirectedGraph.fromVerticesAndEdges(
  ids,
  ids.slice(1).map((i) => [i - 1, i] as const),
  Order.Number,
)

// Fast: describes the graph as an `Expr`, then builds once
DirectedGraph.evaluate(Expr.path(ids), Order.Number)
```

- **Data already in lists:** use `DirectedGraph.fromVerticesAndEdges`.
- **Graphs assembled from parts:** combine `Expr` values, and call `DirectedGraph.evaluate` once at the end.
- **`connect` adds an edge for every pair:** connecting two groups of 1,000 vertices adds a million edges, whichever way you build it.
- **Cheap transformations:** `reverse` and `induce` reuse the existing vertex order instead of re-sorting.

For measured timings, see the [benchmarks](tools/bench/README.md).

## Scope

Undirected graphs, path enumeration, serialization and edge labels are later work.

## Contributing

See [Development](docs/development.md).
