/** Shared case format: one JSON case per line, mirrored line-for-line in Haskell syntax. */

// #######################################
// CASE FORMAT
// #######################################

export type Syntax = ['e'] | ['v', number] | ['o', Syntax, Syntax] | ['c', Syntax, Syntax]

export type Case = {
  readonly expression: Syntax
  /** The `induce` predicate is membership in this set. */
  readonly kept: readonly number[]
  /** The `gmap` function is this lookup table, total over the expression's labels. */
  readonly table: ReadonlyArray<readonly [number, number]>
}

// #######################################
// HASKELL RENDERING
// #######################################

function haskellInt(value: number): string {
  return value < 0 ? `(${value})` : `${value}`
}

function haskellSyntax(node: Syntax): string {
  switch (node[0]) {
    case 'e':
      return 'E'
    case 'v':
      return `V ${haskellInt(node[1])}`
    case 'o':
      return `O (${haskellSyntax(node[1])}) (${haskellSyntax(node[2])})`
    case 'c':
      return `C (${haskellSyntax(node[1])}) (${haskellSyntax(node[2])})`
  }
}

/** A `read`-able `(Expr, [Int], [(Int, Int)])` for the alga oracle. */
export function toHaskell({ expression, kept, table }: Case): string {
  const pairs = table.map(([from, to]) => `(${from},${to})`).join(',')
  return `(${haskellSyntax(expression)},[${kept.join(',')}],[${pairs}])`
}
