# Development

See [Architecture](architecture.md) for a map of the modules.

Use the pnpm version recorded in `package.json`.

```sh
pnpm install
pnpm check          # typecheck, lint, tests, formatting, unused-dependency check
pnpm build          # ESM and declarations into dist/
pnpm differential   # compare against Haskell alga; local only
pnpm bench          # time and retained heap per operation
```

## Tests

The tests check generated graphs with [Hegel](https://hegel.dev/typescript) against an independent set-based model, under several vertex identities, and adapt the relevant alga laws. A property failure prints its shrunk draws and a `reproduceFailure` blob; Hegel also saves it under `.hegel/` and replays it first on the next local run.

The [differential test](../tools/alga-differential/README.md) and the [benchmarks](../tools/bench/README.md) have their own notes.
