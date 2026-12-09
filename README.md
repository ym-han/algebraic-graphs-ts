# algebraic-graphs-ts

Partial TypeScript port of [alga](https://github.com/snowleopard/alga), a library (really, a formalism) for constructing and manipulating graphs in a type-safe, 'correct by construction' way.
Covers directed graphs, including validated DAGs.
Currently requires Effect 4, though I plan to make it possible to use this without Effect eventually.

## Example

`overlay` unions two graphs. `connect` also adds an edge from every vertex on the left to every vertex on the right, so `a.connect(b).connect(c)` includes a direct edge from `a` to `c`.

```ts
import { Effect, Order } from 'effect'
import { Dag, DirectedGraph } from 'algebraic-graphs-ts'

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
  const dag = yield* Effect.fromResult(Dag.make(graph))
  return { sources: Dag.sources(dag), sinks: Dag.sinks(dag), ordered: Dag.topologicalOrder(dag) }
})
```

## Vertex identity

An Effect `Order.Order<A>` determines vertex identity. Two values denote the same vertex when it returns zero. See the [vertex identity guide](docs/vertex-identity.md) for composition, branding, and changing the order.

## DAGs

`Dag.make(graph)` returns `Result<Dag<A>, CycleDetected<A>>`. A failure carries a closed cycle with its first vertex repeated at the end; a self-loop gives `[a, a]`. Topological order is deterministic, but unrelated vertices need not be in comparator order.

- `Dag.induce` and `Dag.reverse` preserve acyclicity without revalidation.
- `Dag.mapVertices` revalidates, because merging vertices can create cycles.
- `Dag.mapVerticesEffect` runs the callback sequentially, then validates. Callback failures keep their error type, and effects already run are not rolled back.
- There is no unchecked `Dag.overlay` or `Dag.connect`: compose `DirectedGraph`s and validate with `Dag.make`.

## Performance notes

Each fluent operation builds a new immutable graph. For large constructions, build an `Expr` and call `DirectedGraph.evaluate(expression, order)` to accumulate edges without building intermediate graphs. Evaluation, folding and DAG validation are iterative, so deep expressions do not overflow the call stack. `reverse` and `induce` reuse the existing vertex order rather than re-sorting.

Evaluation still examines every left-to-right vertex pair at each `connect`. Joining two disjoint sets of `n` vertices adds `n²` edges. For data already in vertex and edge lists, use `DirectedGraph.fromVerticesAndEdges`.

## Scope

Undirected graphs, path enumeration, serialization and edge labels are later work. Graphs are compared by exact edges, not by reachability.

## Development

See [Architecture](docs/architecture.md) for a map of the modules.

Use the pnpm version recorded in `package.json`, and Effect as a peer dependency.

```sh
pnpm install
pnpm check   # typecheck, lint, tests, formatting, unused-dependency check
pnpm build   # ESM and declarations into dist/
```

The tests check generated graphs with fast-check against an independent set-based model, under several vertex identities, and adapt the relevant alga laws. Property failures print a seed and path; replay one with:

```sh
FC_SEED=123 FC_PATH='0:1' pnpm exec vitest run src/graph-properties.test.ts -t 'test name'
```
