# algebraic-graphs-ts

Partial TypeScript port of [alga](https://github.com/snowleopard/alga), a library (really, a formalism) for constructing and manipulating graphs in a way that's type-safe and 'correct by construction'.

Currently requires Effect 4, though I plan to make it possible to use this without Effect eventually.
And currently only supports directed graphs.

## Installation

```sh
npm install algebraic-graphs-ts
```

Requires Node.js 22.19+ (ESM).

## Why algebraic graphs?

How would you construct this DAG?

```mermaid
flowchart LR
    build --> linux[test-linux] & mac[test-mac] & windows[test-windows]
    linux & mac & windows --> npm[publish-npm] & docs[publish-docs]
```

Constructing this manually is error-prone; e.g. you might end up with:

- an edge to a vertex that was never added to the vertex list;
- a vertex removed while its edges stay behind;

By contrast, alga simplifies away a lot of this manual book-keeping and makes it impossible to construct an invalid graph:

```ts
import { Order } from 'effect'
import { DirectedGraph } from 'algebraic-graphs-ts'

const vertex = DirectedGraph.vertex(Order.String)
const group = (...names: string[]) => names.map(vertex).reduce((a, b) => a.overlay(b))

const tests = group('test-linux', 'test-mac', 'test-windows')
const publish = group('publish-npm', 'publish-docs')
const pipeline = vertex('build').connect(tests).overlay(tests.connect(publish))

DirectedGraph.predecessors(pipeline, 'publish-npm') // ['test-linux', 'test-mac', 'test-windows']
```

(`connect` adds an edge from every vertex on the left to every vertex on the right, and `overlay` takes the union; see further explanation below.)

The alga primitives also obey algebraic laws that make it easier to reason about and test your code.

## Worked examples

### Building a graph

alga ([Mokhov, _Algebraic Graphs with Class_](https://github.com/snowleopard/alga-paper/releases/download/final/algebraic-graphs.pdf)) builds every graph from four operations: `empty`, `vertex`, `overlay` and `connect`. Any combination of these is a valid graph: unlike a vertex list plus an edge list, there is no way to make an edge whose endpoint is missing.

For example, to make this graph:

```mermaid
flowchart LR
    start["start"] --> left["left"]
    start --> right["right"]
    left --> finish["finish"]
    right --> finish
```

```ts
import { Order } from 'effect'
import { DirectedGraph } from 'algebraic-graphs-ts'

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
```

Think of `overlay` as a `+`, and `connect` as a `*`; `connect` adds an edge
from every vertex on the left to every vertex on the right,
so `a.connect(b).connect(c)` includes a direct edge from `a` to `c`.

### Vertex identity

The code above creates `vertex('left')` twice, yet the graph has one `left` vertex. That is because `Order.String`, passed to `DirectedGraph.vertex`, decides when two values are the same vertex: they are when it returns zero. See the [vertex identity guide](docs/vertex-identity.md) for composition, branding, and changing the order.

### Directed acyclic graphs

`DirectedAcyclicGraph.make` checks a `DirectedGraph` for cycles. The checked graph has no `overlay` or `connect`, since combining acyclic graphs can create a cycle; `toDirected` gives back the plain graph.

Continuing the graph from [Building a graph](#building-a-graph):

```ts
import { Result } from 'effect'
import { DirectedAcyclicGraph } from 'algebraic-graphs-ts'

const dag = Result.getOrThrow(DirectedAcyclicGraph.make(graph))
DirectedAcyclicGraph.topologicalOrder(dag) // ['start', 'left', 'right', 'finish']

// Or in one step, without keeping the checked graph
DirectedAcyclicGraph.topologicalSort(graph) // Success: ['start', 'left', 'right', 'finish']

// A cycle is returned as a value, starting at its smallest vertex
const cyclic = graph.overlay(vertex('finish').connect(vertex('start')))
DirectedAcyclicGraph.topologicalSort(cyclic) // Failure: { _tag: 'CycleDetected', cycle: ['finish', 'start', 'left'] }
```

The order is the smallest one under the graph's `Order`, so equal graphs give equal orders.

### Effect's `Graph`

The `algebraic-graphs-ts/effect-graph` entry point converts a graph to Effect's index-based [`Graph`](https://effect.website), to use its algorithms (shortest paths, strongly connected components, flows) and diagram export. Each edge's data is its pair of endpoints, and `nodeIndex` gives a vertex's node index:

```ts
import { Graph, Option } from 'effect'
import { fromDirectedGraph } from 'algebraic-graphs-ts/effect-graph'

const converted = fromDirectedGraph(graph)
const node = (name: string) => Option.getOrThrow(converted.nodeIndex(name))

Graph.dijkstra(converted.graph, {
  source: node('start'),
  target: node('finish'),
  cost: ([source, target]) => (source === 'start' && target === 'left' ? 5 : 1),
}) // Some: path [3, 2, 0] (start, right, finish), distance 2
```

`Graph.toMermaid` labels each edge with its endpoints (`left,finish`); pass `edgeLabel: () => ''` to omit them.

See the [API reference](docs/api.md) for the public modules.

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

## Future work

Undirected graphs, path enumeration, serialization and edge labels.

## Contributing

See [Contributing](CONTRIBUTING.md) and [Development](docs/development.md).

## License

[MIT](LICENSE). Original contributions copyright (c) 2026 [ym-han](https://github.com/ym-han).

This project is inspired by and includes adapted examples and tests from [alga](https://github.com/snowleopard/alga), copyright (c) 2016-2025 Andrey Mokhov, also licensed under MIT. The upstream copyright notice is preserved in `LICENSE`.
