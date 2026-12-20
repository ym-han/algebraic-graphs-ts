# Architecture

An `Expr` records how a graph is built. `DirectedGraph.evaluate` turns that expression into topology under a chosen vertex order. `DirectedAcyclicGraph.make` checks that the resulting topology is acyclic.

| Module                 | Purpose                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------ |
| `Algebra`              | Defines the four constructors and provides builders for vertices, edges and paths.   |
| `Expr`                 | Stores immutable construction syntax and supports folding, mapping and substitution. |
| `DirectedGraph`        | Represents directed topology under a chosen vertex identity.                         |
| `DirectedAcyclicGraph` | Represents validated acyclic topology; computes its topological order on first use.  |

## Comparator compatibility

Composition checks comparator references at runtime. This lets two independently created constructors interoperate when they share an order. A per-constructor type tag like Haskell's `ST s` could enforce compatibility statically, at the cost of an extra type parameter on every graph and a requirement to share the constructor.
