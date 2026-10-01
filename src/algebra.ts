/** An interpretation of the four graph constructors. It need not retain syntax. */
export interface Algebra<A, G> {
  readonly empty: () => G
  readonly vertex: (value: A) => G
  readonly overlay: (left: G, right: G) => G
  readonly connect: (from: G, to: G) => G
}

/** Construct an edge together with both endpoints. */
export function edge<A, G>(algebra: Algebra<A, G>, source: A, target: A): G {
  return algebra.connect(algebra.vertex(source), algebra.vertex(target))
}

/** Construct isolated vertices, consuming the iterable once. */
export function vertices<A, G>(algebra: Algebra<A, G>, values: Iterable<A>): G {
  let result = algebra.empty()
  for (const value of values) {
    result = algebra.overlay(result, algebra.vertex(value))
  }
  return result
}

/** Construct edges and their endpoints, consuming the iterable once. */
export function edges<A, G>(algebra: Algebra<A, G>, values: Iterable<readonly [A, A]>): G {
  let result = algebra.empty()
  for (const [source, target] of values) {
    result = algebra.overlay(result, edge(algebra, source, target))
  }
  return result
}

/** Connect consecutive vertices. Empty and singleton paths retain their vertices. */
export function path<A, G>(algebra: Algebra<A, G>, values: Iterable<A>): G {
  let previous: { readonly value: A } | undefined
  let result = algebra.empty()
  for (const value of values) {
    result =
      previous === undefined
        ? algebra.vertex(value)
        : algebra.overlay(result, edge(algebra, previous.value, value))
    previous = { value }
  }
  return result
}
