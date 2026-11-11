# algebraic-graphs-ts

Algebraic graph construction and immutable, validated DAGs for TypeScript, using Effect 4. The design follows Haskell's [alga](https://github.com/snowleopard/alga).

## Model

| Module          | Purpose                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------- |
| `Algebra`       | The four-operation interface, plus vertex, edge, edge-list and path builders                |
| `Expr`          | Immutable construction syntax (`Empty`, `Vertex`, `Overlay`, `Connect`): fold, map, flatMap |
| `DirectedGraph` | Evaluated topology under a chosen vertex identity; may contain cycles                       |
| `Dag`           | Topology proven acyclic, with a cached topological order                                    |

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

Graphs are queryable as soon as they are built, and can be stored and composed later. `DirectedGraph.empty(order)`, `DirectedGraph.overlay(left, right)` and `DirectedGraph.connect(left, right)` are the function forms. Subpath imports are available: `algebraic-graphs-ts/expression`, `/algebra`, `/directed-graph` and `/dag`.

## Vertex identity

Every graph carries an Effect `Order.Order<A>`, which must be a lawful total order. Two values denote the same vertex exactly when the order returns zero. Vertices and neighbour lists are sorted by it, and duplicate vertices and edges collapse.

When several values denote one vertex, the first one encountered is kept: left to right in an expression, the left operand in `overlay`/`connect`, and explicit vertices before edge endpoints in `fromVerticesAndEdges`. Transformations call their callback once per vertex, in comparator order. Expression `map` and `flatMap` instead visit every occurrence.

Composition requires the **same comparator function object** on both operands, and throws a `TypeError` otherwise, even for equivalent comparisons. Reuse a named order or the partially applied constructor. To have the type checker catch mixed rules, brand the vertex type and define its order once, much as a Haskell newtype selects an `Ord` instance:

```ts
import { Brand, Order } from 'effect'

type Username = Brand.Branded<string, 'Username'>
const Username = Brand.nominal<Username>()
const usernameOrder: Order.Order<Username> = Order.mapInput(Order.String, (name: Username) =>
  name.toLowerCase(),
)

const user = DirectedGraph.vertex(usernameOrder)
user(Username('Ada')).connect(user(Username('ada'))) // one vertex, with a self-loop
user(Username('Ada')).connect(DirectedGraph.vertex(Order.String)('b')) // type error
```

A per-constructor type tag, like Haskell's `ST s`, could reject all mixing statically. It was not adopted because it would add a type parameter to every graph and stop graphs from separate constructors that share an order from being combined.

To reinterpret a graph under another order, which can merge vertices and create cycles, use `DirectedGraph.evaluate(DirectedGraph.toExpression(graph), anotherOrder)`. `DirectedGraph.equals(left, right, order)` compares exact topology under an explicitly chosen order.

Graphs, returned arrays, edge tuples, expression nodes and cycle reports are immutable. Vertex payloads remain caller-owned, so their identity-relevant fields must stay stable; use IDs as vertices when application data is mutable.

## DAGs

`Dag.make(graph)` returns `Result<Dag<A>, CycleDetected<A>>`. A failure carries a closed cycle with its first vertex repeated at the end; a self-loop gives `[a, a]`. Topological order is deterministic, but unrelated vertices need not be in comparator order.

- `Dag.induce` and `Dag.reverse` preserve acyclicity without revalidation.
- `Dag.mapVertices` revalidates, because merging vertices can create cycles.
- `Dag.mapVerticesEffect` runs the callback sequentially, then validates. Callback failures keep their error type, and effects already run are not rolled back.
- There is no unchecked `Dag.overlay` or `Dag.connect`: compose `DirectedGraph`s and validate with `Dag.make`.

## Performance notes

Each fluent operation builds a new immutable graph. For large constructions, build an `Expr` and call `DirectedGraph.evaluate(expression, order)`, which accumulates edges once without intermediate graphs. Evaluation, folding and DAG validation are iterative, so deep expressions do not overflow the call stack. `reverse` and `induce` reuse the existing vertex order rather than re-sorting.

## Scope

Undirected graphs, path enumeration, serialization and edge labels are later work. Graphs are compared by exact edges, not by reachability.

## Development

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
