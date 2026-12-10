/** Hegel generators and harness shared by the property tests. */
import { Array as Arr } from 'effect'
import * as hegel from '@hegeldev/hegel'
import * as gs from '@hegeldev/hegel/generators'
import * as Expr from '../expression.js'
import { relation } from './model.js'

// #######################################
// HARNESS
// #######################################

// Hegel prints a shrunk failure's draws, saves it under .hegel/ and replays it first on the
// next local run; CI runs are derandomized.
const settings = { testCases: 200 }
export const property = (body: (tc: hegel.TestCase) => void) => hegel.test(body, settings)
export const propertyAsync = (body: (tc: hegel.TestCase) => Promise<void>) =>
  hegel.testAsync(body, settings)

/** A random function, drawing each argument's result on its first call. */
export function drawFunction<A, B>(
  tc: hegel.TestCase,
  results: gs.PrintableGenerator<B>,
  name: string,
): (value: A) => B {
  // Boxed, so a memoised `undefined` result still counts as known
  const table = new Map<A, { result: B }>()
  return (value) => {
    const known = table.get(value)
    if (known !== undefined) return known.result
    const result = tc.drawSilent(results)
    tc.note(`${name}(${JSON.stringify(value)}) = ${JSON.stringify(result)}`)
    table.set(value, { result })
    return result
  }
}

// #######################################
// GENERATORS
// #######################################

// ##############################
// Expressions
// ##############################

export const labels = Array.from({ length: 9 }, (_, index) => index - 4)
export const label = gs.sampledFrom(labels)

export const expressions = (maxDepth: number) =>
  gs.recursive<Expr.Expr<number>>(
    gs.oneOf<Expr.Expr<number>>(
      gs.just(Expr.empty<number>()).printWith((_, printer) => printer.text('empty()')),
      label.map(Expr.vertex).printAsCall('vertex'),
    ),
    (children) =>
      gs.oneOf<Expr.Expr<number>>(
        gs
          .tuples(children, children)
          .map(([left, right]) => Expr.overlay(left, right))
          .printAsCall('overlay'),
        gs
          .tuples(children, children)
          .map(([left, right]) => Expr.connect(left, right))
          .printAsCall('connect'),
      ),
    { maxDepth },
  )
export const expression = expressions(4)

// ##############################
// Relations
// ##############################

const node = gs.integers({ minValue: 0, maxValue: 8 })
export const arbitraryRelation = gs
  .tuples(gs.arrays(node, { maxSize: 12 }), gs.arrays(gs.tuples(node, node), { maxSize: 28 }))
  .map(([vertices, edges]) => relation(vertices, edges))

// Arbitrary label order prevents accidentally assuming numeric order is topological.
// Ranking endpoints constructs only DAGs; no rejection sampling is needed.
const rank = gs.integers({ minValue: 0, maxValue: 15 })
export const acyclicRelation = gs
  .tuples(
    gs.arrays(gs.integers({ minValue: -30, maxValue: 30 }), { maxSize: 16, unique: true }),
    gs.arrays(gs.tuples(rank, rank), { maxSize: 40 }),
  )
  .map(([vertices, pairs]) =>
    relation(
      vertices,
      pairs
        .filter(() => vertices.length > 0)
        .map(([a, b]) => [a % vertices.length, b % vertices.length] as const)
        .filter(([a, b]) => a !== b)
        .map(([a, b]): [number, number] => [
          Arr.getUnsafe(vertices, Math.min(a, b)),
          Arr.getUnsafe(vertices, Math.max(a, b)),
        ]),
    ),
  )
