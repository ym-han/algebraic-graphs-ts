# Benchmarks

```bash
pnpm bench        # sizes up to 100k vertices; takes about a minute
pnpm bench 0.1    # every size scaled by 0.1
```

`bench.ts` builds synthetic graphs (paths, sparse random DAGs, dense connects, and graphs built
one `overlay` at a time), then runs each query and transformation on them. Every run is an
Effect span collected by a recording tracer. The report gives, per operation and size, the
median time of 5 runs after a warm-up pass, and the heap the result retains after a full GC.
Output goes to stdout as TSV; pipe it through `column -t -s$'\t'` to read it.
