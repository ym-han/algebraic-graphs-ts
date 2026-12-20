# Differential test against alga

A one-off, locally run check that this library agrees with Haskell
[alga](https://github.com/snowleopard/alga)'s `Algebra.Graph.AdjacencyMap` on random
expressions. It is not part of `pnpm check` or CI.

## Running

```bash
pnpm differential              # 2000 cases, fresh seed
pnpm differential 20000 42     # count and seed
```

`pnpm differential` runs `tools/alga-differential/run.sh`. It needs GHC (from `~/.ghcup/bin` or
`PATH`) and an alga source checkout, by default the sibling `../alga` (override with
`ALGA_DIR`). alga is compiled straight from its `src/` with its cabal `default-extensions`; it only
needs GHC boot packages, so nothing is downloaded. Build outputs, cases and alga's results go to
`WORK_DIR` (default `$TMPDIR/alga-differential`). The run exits non-zero on any exact-match
failure and prints the seed and case index for each; rerun with the same count and seed to
reproduce, then read the case from `cases.jsonl` in the work directory.

## What runs where

1. `generate.ts` draws cases with Hegel from a printable seed and writes each one twice,
   line for line: `cases.jsonl` for TypeScript and `cases.hs.txt` as Haskell `read` syntax. A case
   is an expression (empty, vertex, overlay, connect over small integers), a set of kept vertices
   for `induce`, and a lookup table for `gmap`. Half the expressions use few labels, so they repeat
   vertices and are often cyclic; the other half have distinct, shuffled labels and are always
   acyclic, so topological orders get exercised on larger graphs.
2. `AlgaOracle.hs` evaluates each case with alga and prints one JSON line of results.
3. `compare.ts` computes the same with this library and compares.

## Comparison rules

Must match exactly (a mismatch is a bug):

| alga                     | this library                                               |
| ------------------------ | ---------------------------------------------------------- |
| `vertexList`, `edgeList` | `evaluate(…, Order.Number)`, then `vertexList`, `edgeList` |
| `postSet`, `preSet`      | `successors`, `predecessors`, for each vertex              |
| `transpose`              | `reverse`                                                  |
| `induce`                 | `induce`                                                   |
| `gmap`                   | `mapVertices(…, Order.Number)`                             |
| `isAcyclic`              | `DirectedAcyclicGraph.make` succeeds                       |

Intentionally different, so they are checked on their own and only counted against alga:

- **Topological order.** `DirectedAcyclicGraph.topologicalOrder` is the smallest topological
  order. The comparer checks this independently: each vertex must be the least unplaced one whose
  predecessors are all placed. alga's `topSort` is a reverse DFS postorder and, despite its
  documentation, is not always the smallest: for edges 1→3, 4→1, 4→2 it gives `[4,1,3,2]`,
  while ours is `[4,1,2,3]`.
- **Cycles.** `DirectedAcyclicGraph.make`'s cycle must be simple, follow real edges (including
  last to first), and start at its smallest vertex. alga starts its DFS at the largest vertex and
  reports the cycle in a different rotation, so the two often name different cycles. The summary
  counts cycles that are rotations of alga's and cycles that are different.
