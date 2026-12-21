# Development

Use Node.js 24 and the pnpm version in `package.json`. With Nix flakes enabled,
`nix develop` provides both from the pinned toolchain.

```sh
pnpm install --frozen-lockfile
pnpm check          # typecheck, lint, tests, formatting, Knip
pnpm build          # clean build into dist/
pnpm check:package  # test an installed tarball
pnpm bench          # time and retained heap per operation
```

See [Architecture](architecture.md) for the module layout and
[Benchmarks](../tools/bench/README.md) for performance testing.

## Tests

[Hegel](https://hegel.dev/typescript) checks generated graphs against an independent
set-based model and the alga laws. Property failures print shrunk draws and a
`reproduceFailure` blob, saved under `.hegel/` for replay on the next local run.

The [differential test](../tools/alga-differential/README.md) compares against
Haskell alga. After installing the JavaScript dependencies, run it in the pinned
oracle shell (GHC 9.8 and alga source):

```sh
nix develop .#oracle -c pnpm differential 2000 42
```

## Package checks

`pnpm check:package` builds and packs the library, runs publint and Are the Types
Wrong?, then checks imports, strict TypeScript declarations, runtime behavior
and source maps in a temporary consumer. Failed workspaces are kept for debugging.

CI tests the minimum supported versions and a recent combination. To select
consumer versions locally, use `pnpm check:package 4.2.1 7.0.2` (Effect and TypeScript).

## Updating Nix

The shells support x86-64 Linux, ARM64 Linux and ARM64 macOS. To update Nixpkgs,
run `nix flake update nixpkgs`. If pnpm changes, update `packageManager` and run
`pnpm install --lockfile-only` inside the shell. Review the lockfile and rerun checks
with a frozen install.

Use `nix fmt` and `nix flake check --all-systems --no-build` to check the flake.
Nix CI runs on toolchain, dependency and oracle changes, weekly, and on demand.
