# algebraic-graphs-ts

Algebraic graph construction and immutable, validated DAGs for TypeScript, using Effect 4.

The initial core is implemented.

## Model

| Module          | Purpose                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------- |
| `Algebra`       | Four-operation interface and reusable edge, vertex, edge-list and path builders                   |
| `Expr`          | Immutable `Empty`, `Vertex`, `Overlay`, `Connect` constructor classes; fold, map and substitution |
| `DirectedGraph` | Evaluated topology under a chosen vertex identity, including cyclic graphs                        |
| `Dag`           | Validated acyclic topology with a cached topological order                                        |

`overlay` unions graphs. `connect` also adds every edge from a vertex in its left operand to a vertex in its right operand. An expression can describe cycles; DAG construction checks for them.

```ts
import { Effect, Order } from 'effect'
import { Dag, DirectedGraph } from 'algebraic-graphs-ts'

const vertex = DirectedGraph.vertex(Order.String)
const left = vertex('start')
  .connect(vertex('left'))
  .overlay(vertex('left').connect(vertex('finish')))
const right = vertex('start')
  .connect(vertex('right'))
  .overlay(vertex('right').connect(vertex('finish')))
const graph = left.overlay(right)

const program = Effect.gen(function* () {
  const dag = yield* Effect.fromResult(Dag.make(graph))
  return {
    sources: Dag.sources(dag), // ['start']
    sinks: Dag.sinks(dag), // ['finish']
    ordered: Dag.topologicalOrder(dag),
  }
})

const result = Effect.runSync(program)
```

Subpath imports are also available: `algebraic-graphs-ts/expression`, `/algebra`, `/directed-graph`, and `/dag`.

## Identity and ownership

Pass an Effect `Order.Order<A>` when evaluating an expression or constructing topology. The order must be a lawful total order: consistent and transitive. Two values denote the same vertex exactly when the order returns zero. Vertices and neighbor lists are sorted by that order; duplicate vertices and edges are collapsed. The first encountered equivalent value is retained as the representative.

For expressions, encounter order is left-to-right occurrence order. For `fromVerticesAndEdges`, explicit vertices precede edge endpoints. Transformations visit the source vertex list in comparator order. `DirectedGraph.equals(left, right, order)` compares exact topology after interpreting both operands under the explicitly chosen order.

Graph storage, output arrays, edge tuples, expression nodes and cycle diagnostics are immutable. Expression classes carry private type markers, so ordinary object literals cannot masquerade as library-created nodes in TypeScript. Vertex payloads remain caller-owned: comparison behavior and identity-relevant fields must stay stable. Use IDs as vertices when associated application data is mutable. Expressions must be finite, trusted syntax; decoding untrusted objects is outside this API.

## DAG guarantees

`Dag.make(graph)` returns `Result<Dag<A>, CycleDetected<A>>`. A failure contains a closed directed cycle, with its first vertex repeated at the end. A self-loop produces `[a, a]`.

A valid DAG may be empty or have several sources and sinks. Topological order is deterministic, but unrelated vertices need not appear in comparator order. `Dag.toDirected` shares the immutable topology.

- `Dag.induce` and `Dag.reverse` preserve acyclicity without revalidation.
- `Dag.mapVertices` returns a checked result: identifying vertices can introduce cycles.
- `Dag.mapVerticesEffect` runs the callback sequentially, once per semantic vertex in comparator order, then checks the mapped graph. Callback failures retain their error type. Already executed effects are not rolled back.
- Compose directed graphs freely and validate with `Dag.make` when acyclicity is required. There is no unchecked `Dag.connect` or `Dag.overlay`.

Expression `map` and `flatMap` visit **occurrences**, which can include the same vertex several times. Evaluated graph transformations visit each semantic vertex once. Effect is required, but pure construction and successful DAG queries are ordinary synchronous functions.

## Direct construction

Choose the comparison rule once by partially applying the vertex constructor:

```ts
import { Order } from 'effect'
import { Dag, DirectedGraph } from 'algebraic-graphs-ts'

const vertex = DirectedGraph.vertex(Order.String)
const ab = vertex('a').connect(vertex('b'))
const bc = vertex('b').connect(vertex('c'))
const graph = ab.overlay(bc)
const checked = Dag.make(graph)
```

The resulting graphs are immediately queryable with functions such as `DirectedGraph.successors(graph, 'a')`. They can be stored and composed later without a callback scope. `DirectedGraph.empty(order)` creates an empty graph with the same identity policy. `DirectedGraph.connect(left, right)` and `DirectedGraph.overlay(left, right)` also provide function forms of the methods. `Dag.vertex(order)(value)` creates a singleton whose acyclicity is already known.

Composition requires the **same comparator function object** on both operands, including empty graphs. Different functions throw a `TypeError`, even if they happen to implement equivalent comparisons. Reuse a named order or the partially applied constructor; do not recreate custom orders for each vertex. Left-operand representatives win when identities overlap.

To have the type checker catch mixed comparison rules, brand the vertex type and define its order once, much as a Haskell newtype selects an `Ord` instance:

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

The runtime check still covers different orders for the same unbranded type. A per-constructor type tag, like Haskell's `ST s`, could reject such mixing statically, but it would add a type parameter to every graph and prevent combining graphs built by separately created constructors that share an order.

To explicitly reinterpret existing topology under another order:

```ts
const reinterpreted = DirectedGraph.evaluate(DirectedGraph.toExpression(graph), anotherOrder)
```

Reinterpretation can merge vertices and create cycles; it cannot recover previously merged values or original construction history.

Each fluent operation materializes an immutable graph. For large constructions, expression evaluation remains available: `DirectedGraph.evaluate(expression, order)` accumulates edges in one builder and avoids intermediate adjacency graphs. Pass its result to `Dag.make` if acyclicity is required. Chained `connect` adds all edges between its operands: `a.connect(b).connect(c)` includes a direct edge from a to c as well as a to b and b to c.

## Scope

Undirected graphs, path enumeration and serialization are later work. The package preserves exact edges; it does not identify graphs merely because their reachability is the same.

## Development

Use the pnpm version recorded in `package.json`.

```sh
pnpm install
pnpm check
pnpm build
```

`pnpm check` runs strict TypeScript checking, oxlint, Vitest and oxfmt's formatting check. `pnpm format` applies formatting. The build emits ESM JavaScript and declarations into `dist/`, excluding tests.

Effect is a required peer dependency with a pinned development version. Version control uses Jujutsu with a colocated Git repository.

### Tests

The suite combines focused regression tests, exhaustive validation of all 512 directed relations on three vertices, compile-time opacity checks, and fast-check properties. Each property runs 200 generated cases with shrinking. Generated expressions are checked against an independent finite vertex/edge relation; generated cycle checks use a reachability oracle independent of the implementation's DFS. The interpretation, validation, `induce` and `reverse` properties also run under coarser identities (several labels per vertex) and a reversed order, where the model works on keys. Object-valued vertices check by reference that composition and transformations keep the first representative and call back once per vertex in comparator order.

Relevant laws and scenarios are adapted from Haskell alga. These are conceptual adaptations, not a complete port: exact topological sequences, textual formatting and APIs absent from this package are not tested.

Assertions accept any valid topological order or cycle witness, and either frozen views or defensive copies, so tests do not pin incidental implementation choices. Stable payloads and lawful comparators are caller preconditions and are not exercised. The generators' finite bounds (expression depth four, small label domains to force collisions, DAGs up to sixteen vertices) provide evidence, not a proof or a scaling benchmark. Separate 50,000-vertex left- and right-nested constructions check that folding, mapping, evaluation, DAG validation and expression round trips do not depend on the JS call stack.

Run just the properties:

```sh
pnpm exec vitest run src/graph-properties.test.ts
```

Failures report a seed and shrink path. Replay the failing property using those values and its test name:

```sh
FC_SEED=123 FC_PATH='0:1' pnpm exec vitest run src/graph-properties.test.ts -t 'test name'
```

The seed and path above are placeholders; normal runs use fresh seeds.
