/**
 * Writes reproducible random cases for the alga differential test.
 * Usage: node generate.js <out-dir> [count] [seed]
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import fc from 'fast-check'
import { toHaskell, type Case, type Syntax } from './cases.js'

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index)

// Leaves are rarer than operators below the root, so most expressions are not trivial.
function syntax(depth: number, label: fc.Arbitrary<number>): fc.Arbitrary<Syntax> {
  const leaf = fc.oneof(
    fc.constant<Syntax>(['e']),
    label.map((value): Syntax => ['v', value]),
  )
  if (depth === 0) return leaf
  const children = fc.tuple(syntax(depth - 1, label), syntax(depth - 1, label))
  return fc.oneof(
    { arbitrary: leaf, weight: 1 },
    { arbitrary: children.map(([left, right]): Syntax => ['o', left, right]), weight: 2 },
    { arbitrary: children.map(([left, right]): Syntax => ['c', left, right]), weight: 2 },
  )
}

/** Few labels, so vertices repeat and connects often close cycles. */
const free = syntax(6, fc.constantFrom(...range(-5, 5)))

function relabel(node: Syntax, labels: readonly number[], next = { leaf: 0 }): Syntax {
  switch (node[0]) {
    case 'e':
      return node
    case 'v':
      return ['v', labels[next.leaf++]!]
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
const acyclic: fc.Arbitrary<Syntax> = syntax(5, fc.constant(0)).chain((shape) => {
  const leaves = leafCount(shape)
  if (leaves === 0) return fc.constant(shape)
  const position = fc.nat(leaves - 1)
  return fc
    .tuple(
      fc.shuffledSubarray(range(-20, 43), { minLength: leaves, maxLength: leaves }),
      fc.array(fc.tuple(position, position), { maxLength: leaves }),
    )
    .map(([labels, extra]) =>
      extra
        .filter(([from, to]) => from < to)
        .reduce<Syntax>(
          (graph, [from, to]) => ['o', graph, ['c', ['v', labels[from]!], ['v', labels[to]!]]],
          relabel(shape, labels),
        ),
    )
})

function labelsOf(node: Syntax): number[] {
  if (node[0] === 'e') return []
  if (node[0] === 'v') return [node[1]]
  return [...labelsOf(node[1]), ...labelsOf(node[2])]
}

// gmap images are drawn from the case's own labels, so they merge vertices at a natural rate.
const testCase: fc.Arbitrary<Case> = fc.oneof(free, acyclic).chain((expression) => {
  const labels = [...new Set(labelsOf(expression))].sort((a, b) => a - b)
  const image = labels.length === 0 ? fc.constant(0) : fc.constantFrom(...labels)
  return fc.record({
    expression: fc.constant(expression),
    kept: fc.subarray(labels),
    table: fc.tuple(...labels.map((value) => image.map((to): [number, number] => [value, to]))),
  })
})

const [outDir, count = '2000', seed = String(Date.now() % 2 ** 31)] = process.argv.slice(2)
if (outDir === undefined) throw new Error('usage: generate <out-dir> [count] [seed]')

const cases = fc.sample(testCase, { numRuns: Number(count), seed: Number(seed) })
writeFileSync(
  join(outDir, 'cases.jsonl'),
  cases.map((each) => JSON.stringify(each)).join('\n') + '\n',
)
writeFileSync(join(outDir, 'cases.hs.txt'), cases.map(toHaskell).join('\n') + '\n')
writeFileSync(join(outDir, 'seed'), `${seed}\n`)
console.log(`generated ${cases.length} cases with seed ${seed}`)
