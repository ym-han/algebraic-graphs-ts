# algebraic-graphs-ts

Algebraic graph construction and immutable, validated DAGs for TypeScript, using Effect 4.

The initial core is implemented. The package remains private while its API takes shape.

## Model

| Module          | Purpose                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------- |
| `Algebra`       | Four-operation interface and reusable edge, vertex, edge-list and path builders                   |
| `Expr`          | Immutable `Empty`, `Vertex`, `Overlay`, `Connect` constructor classes; fold, map and substitution |
| `DirectedGraph` | Evaluated topology under a chosen vertex identity, including cyclic graphs                        |
| `Dag`           | Validated acyclic topology with a cached topological order                                        |

`overlay` unions graphs. `connect` also adds every edge from a vertex in its left operand to a vertex in its right operand. An expression can describe cycles; DAG compilation checks for them.

```ts
import { Effect, Order } from 'effect'
import { Dag, Expr } from 'algebraic-graphs-ts'

const expression = Expr.overlay(
  Expr.path(['start', 'left', 'finish']),
  Expr.path(['start', 'right', 'finish']),
)

const program = Effect.gen(function* () {
  const dag = yield* Effect.fromResult(Dag.compile(expression, Order.String))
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

Pass an Effect `Order.Order<A>` when evaluating an expression or constructing topology. Two values denote the same vertex exactly when the order returns zero. Vertices and neighbor lists are sorted by that order; duplicate vertices and edges are collapsed. The first encountered equivalent value is retained as the representative.

For expressions, encounter order is left-to-right occurrence order. For `fromVerticesAndEdges`, explicit vertices precede edge endpoints. Transformations visit the source vertex list in comparator order. `DirectedGraph.equals(left, right, order)` compares exact topology after interpreting both operands under the explicitly chosen order.

Graph storage, output arrays, edge tuples, expression nodes and cycle diagnostics are immutable. Expression classes carry private type markers, so ordinary object literals cannot masquerade as library-created nodes in TypeScript. Vertex payloads remain caller-owned: comparison behavior and identity-relevant fields must stay stable. Use IDs as vertices when associated application data is mutable. Expressions must be finite, trusted syntax; decoding untrusted objects is outside this API.

## DAG guarantees

`Dag.compile` and `Dag.fromDirected` return `Result<Dag<A>, CycleDetected<A>>`. A failure contains a closed directed cycle, with its first vertex repeated at the end. A self-loop produces `[a, a]`.

A valid DAG may be empty or have several sources and sinks. Topological order is deterministic, but unrelated vertices need not appear in comparator order. `Dag.toDirected` shares the immutable topology.

- `Dag.induce` and `Dag.reverse` preserve acyclicity without revalidation.
- `Dag.mapVertices` returns a checked result: identifying vertices can introduce cycles.
- `Dag.mapVerticesEffect` runs the callback sequentially, once per semantic vertex in comparator order, then checks the mapped graph. Callback failures retain their error type. Already executed effects are not rolled back.
- Compose arbitrary graphs through expressions and validate at the boundary. There is no unchecked `Dag.connect` or `Dag.overlay`.

Expression `map` and `flatMap` visit **occurrences**, which can include the same vertex several times. Evaluated graph transformations visit each semantic vertex once. Effect is required, but pure construction and successful DAG queries are ordinary synchronous functions.

## Direct construction

Builders can target topology without creating an expression:

```ts
import { Order } from 'effect'
import { Algebra, Dag, DirectedGraph } from 'algebraic-graphs-ts'

const graph = DirectedGraph.build(Order.String, (algebra) => Algebra.path(algebra, ['a', 'b', 'c']))
const checked = Dag.fromDirected(graph)
```

The callback is generic over its fragment type: it can combine values created by its supplied algebra, while TypeScript rejects completed graphs or fragments from another construction. The interpreter remains private, and ordinary composition needs no comparator-compatibility checks.

To include an existing graph explicitly, use `Expr.fold(DirectedGraph.toExpression(graph), algebra)` inside the callback. This reinterprets the snapshot under the chosen order and may merge vertices; it does not recover previously merged values or construction history. DAG validation must follow construction if acyclicity is required.

For large expression builds, prefer `DirectedGraph.evaluate` or `Dag.compile`: evaluation accumulates edges in one builder and avoids intermediate immutable adjacency graphs. Repeated operations inside `build` materialize each intermediate graph.

## Scope

Undirected graphs, unique-terminal refinement (`TwoTerminalDag`), path enumeration, serialization, ladder annotations are later work. The package preserves exact edges; it does not identify graphs merely because their reachability is the same.

The [core specification](cc-notes/specs/dag-core.md) records graph semantics, identity, ownership and validation guarantees.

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

The suite combines focused regression tests, exhaustive validation of all 512 directed relations on three vertices, compile-time opacity checks, and fast-check properties. Each property runs 200 generated cases with shrinking. Generated expressions are checked against an independent finite vertex/edge relation; generated cycle checks use a reachability oracle independent of the implementation's DFS.

Relevant laws and scenarios are adapted from Haskell alga and earlier graph tests. See the [test rationale and source mapping](cc-notes/test/justifications.md) for coverage and intentional differences from those libraries.

Run just the properties:

```sh
pnpm exec vitest run src/graph-properties.test.ts
```

Failures report a seed and shrink path. Replay the failing property using those values and its test name:

```sh
FC_SEED=123 FC_PATH='0:1' pnpm exec vitest run src/graph-properties.test.ts -t 'test name'
```

The seed and path above are placeholders; normal runs use fresh seeds.
