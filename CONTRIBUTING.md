# Contributing

See the [development guide](docs/development.md) for installing dependencies,
using the optional Nix shell, and running tests and benchmarks.

When reporting a bug, include the library, Effect, Node.js and TypeScript
versions, a minimal example, and the expected and actual behavior. For changes
to the public API or graph semantics, open an issue to discuss the proposal first.

Before submitting changes, run `pnpm check`. Run `pnpm check:package` for changes
to public APIs, dependencies or packaging. Use `pnpm format` to apply the
repository's formatting. Graph behavior changes should include appropriate tests;
the [differential test guide](tools/alga-differential/README.md) explains how to
compare the implementation with upstream alga.

Contributions are made under the project's [MIT license](LICENSE). Preserve
applicable attribution when adapting existing open-source code.
