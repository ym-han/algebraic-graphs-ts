# algebraic-graphs-ts

An Effect-based TypeScript library for algebraic graph construction and validated directed acyclic graphs.

This repository currently contains the package and tooling scaffold. Graph operations are not implemented yet, and the package is private while its API takes shape.

## Design direction

- Require Effect and use its comparison and result types directly.
- Retain a closed union of `Empty`, `Vertex`, `Overlay`, and `Connect` constructor classes for graph expressions.
- Share builders through the four-operation algebra; builders may target expressions or directed topology directly.
- Separate immutable directed topology from the validated `Dag` guarantee.
- Start with DAGs. Undirected graphs can follow independently.
- Keep ladder annotations and the stronger `TwoTerminalDag` guarantee separate from general acyclicity.

Detailed design notes are in the local task-notes repository:


## Development

Use the pnpm version recorded in `package.json`.

```sh
pnpm install
pnpm check
pnpm build
```

`pnpm check` runs TypeScript, oxlint, and the oxfmt formatting check. Run `pnpm format` to apply formatting. The build emits ESM JavaScript and declaration files into `dist/`.

Effect is a required peer dependency, with a pinned development version. The repository uses strict TypeScript with unchecked indexed access enabled and Jujutsu with a colocated Git repository.
