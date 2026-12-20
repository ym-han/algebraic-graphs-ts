# Development

See [Architecture](architecture.md) for a map of the modules.

Use Node.js 24 and the pnpm version recorded in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm check          # typecheck, lint, tests, formatting, unused-dependency check
pnpm build          # ESM and declarations into dist/
pnpm differential   # compare against Haskell alga (requires GHC and alga source)
pnpm bench          # time and retained heap per operation
```

## Nix development environment

If you have Nix with flakes enabled, the development shell provides Node.js 24 and
pnpm from the Nixpkgs revision in `flake.lock`. The shell checks that pnpm matches
the `packageManager` version in `package.json`, so CI and contributors use the
same version.

```sh
nix develop
pnpm install --frozen-lockfile
pnpm check
pnpm build
```

The separate `oracle` shell also provides GHC 9.8 and the locked alga source.
After installing the JavaScript dependencies, run the differential test in that shell.

```sh
nix develop .#oracle -c pnpm differential 2000 42
```

The shells are defined for x86-64 Linux, ARM64 Linux and ARM64 macOS. JavaScript
dependencies are installed from `pnpm-lock.yaml` as usual. Initial setup requires
network access to download uncached tools and packages.

Use `nix fmt` to format Nix files and `nix flake check --all-systems --no-build`
to check the flake definitions. The Nix CI workflow checks formatting, installs
dependencies, builds and tests the library, and runs the differential test. It
runs on toolchain, dependency and differential-test changes, weekly, and on demand.

To update the toolchain, run `nix flake update nixpkgs`. If the packaged pnpm
version changed, update `packageManager` and regenerate its lockfile entries with
`pnpm install --lockfile-only` inside the shell. Review the lockfile changes, then
rerun the checks with a frozen install.

## Tests

The tests check generated graphs with [Hegel](https://hegel.dev/typescript) against an independent set-based model, under several vertex identities, and adapt the relevant alga laws. A property failure prints its shrunk draws and a `reproduceFailure` blob; Hegel also saves it under `.hegel/` and replays it first on the next local run.

The [differential test](../tools/alga-differential/README.md) and the [benchmarks](../tools/bench/README.md) have their own notes.
