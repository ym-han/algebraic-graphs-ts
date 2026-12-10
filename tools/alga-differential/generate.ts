/**
 * Writes reproducible random cases for the alga differential test.
 * Usage: node generate.js <out-dir> [count] [seed]
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { Array as Arr } from 'effect'
import * as hegel from '@hegeldev/hegel'
import * as gs from '@hegeldev/hegel/generators'
import { toHaskell, type Case, type Syntax } from './cases.js'

// #######################################
// EXPRESSION GENERATORS
// #######################################

// ##############################
// Shared helpers
// ##############################

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index)

// ##############################
// Unrestricted expressions
// ##############################

// Leaves are rarer than operators below the root, so most expressions are not trivial.
const syntax = (
  depth: number,
  label: gs.PrintableGenerator<number>,
): gs.PrintableGenerator<Syntax> =>
  gs.composite((tc) => {
    const kind = tc.draw(gs.integers({ minValue: 0, maxValue: depth === 0 ? 1 : 9 }))
    if (kind === 0) return ['e']
    if (kind === 1) return ['v', tc.draw(label)]
    const child = syntax(depth - 1, label)
    return [kind < 6 ? 'o' : 'c', tc.draw(child), tc.draw(child)]
  })

/** Few labels, so vertices repeat and connects often close cycles. */
const free = syntax(6, gs.sampledFrom(range(-5, 5)))

// ##############################
// Acyclic expressions
// ##############################

function relabel(node: Syntax, labels: readonly number[], next = { leaf: 0 }): Syntax {
  switch (node[0]) {
    case 'e':
      return node
    case 'v':
      return ['v', Arr.getUnsafe(labels, next.leaf++)]
    case 'o':
    case 'c':
      return [node[0], relabel(node[1], labels, next), relabel(node[2], labels, next)]
  }
}

const leafCount = (node: Syntax): number =>
  node[0] === 'e' ? 0 : node[0] === 'v' ? 1 : leafCount(node[1]) + leafCount(node[2])

/**
 * Always acyclic: with distinct leaves every connect points rightwards in leaf order, and so
 * do the extra edges. Labels are shuffled, so numeric order is unrelated to that leaf order.
 */
const acyclic = gs.composite((tc): Syntax => {
  const shape = tc.draw(syntax(5, gs.just(0)))
  const leaves = leafCount(shape)
  if (leaves === 0) return shape
  const labels = tc.draw(
    gs.samples(range(-20, 43), { minSize: leaves, maxSize: leaves, replacement: false }),
  )
  const position = gs.integers({ minValue: 0, maxValue: leaves - 1 })
  return tc
    .draw(gs.arrays(gs.tuples(position, position), { maxSize: leaves }))
    .filter(([from, to]) => from < to)
    .reduce<Syntax>(
      (graph, [from, to]) => [
        'o',
        graph,
        ['c', ['v', Arr.getUnsafe(labels, from)], ['v', Arr.getUnsafe(labels, to)]],
      ],
      relabel(shape, labels),
    )
})

// ##############################
// Whole cases
// ##############################

function labelsOf(node: Syntax): number[] {
  if (node[0] === 'e') return []
  if (node[0] === 'v') return [node[1]]
  return [...labelsOf(node[1]), ...labelsOf(node[2])]
}

// gmap images are drawn from the case's own labels, so they merge vertices at a natural rate.
const testCase = gs.composite((tc): Case => {
  const expression = tc.draw(gs.oneOf(free, acyclic))
  const labels = [...new Set(labelsOf(expression))].sort((a, b) => a - b)
  return {
    expression,
    kept: tc.draw(gs.subsequences(labels)),
    table: labels.map((value) => [value, tc.draw(gs.sampledFrom(labels))]),
  }
})

// #######################################
// WRITING CASES
// #######################################

const [outDir, count = '2000', seed = String(Date.now() % 2 ** 31)] = process.argv.slice(2)
if (outDir === undefined) throw new Error('usage: generate <out-dir> [count] [seed]')

// Hegel has no sampling call, so collect the draws of a passing run; a fixed seed and no
// failure database make it reproducible.
const cases: Case[] = []
hegel.test((tc) => void cases.push(tc.draw(testCase)), {
  testCases: Number(count),
  seed: BigInt(seed),
  database: hegel.Database.disabled,
  phases: [hegel.Phase.Generate],
})
writeFileSync(
  join(outDir, 'cases.jsonl'),
  cases.map((each) => JSON.stringify(each)).join('\n') + '\n',
)
writeFileSync(join(outDir, 'cases.hs.txt'), cases.map(toHaskell).join('\n') + '\n')
writeFileSync(join(outDir, 'seed'), `${seed}\n`)
console.log(`generated ${cases.length} cases with seed ${seed}`)
