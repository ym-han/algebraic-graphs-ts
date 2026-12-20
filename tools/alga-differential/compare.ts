/**
 * Compares this library against alga's oracle output, case by case.
 * Usage: node compare.js <work-dir>   (reads cases.jsonl, alga.jsonl and seed)
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { Array as Arr, Order, Result } from 'effect'
import { DirectedAcyclicGraph, DirectedGraph, Expr } from '../../src/index.js'
import type { Case, Syntax } from './cases.js'

// #######################################
// INPUTS
// #######################################

// ##############################
// Types
// ##############################

type Topology = { vertices: number[]; edges: [number, number][] }
type AlgaResult = {
  graph: Topology
  postSet: number[][]
  preSet: number[][]
  transpose: Topology
  induce: Topology
  gmap: Topology
  acyclic: boolean
  topSort: { order: number[] } | { cycle: number[] }
}

// ##############################
// Loading
// ##############################

const workDir = process.argv[2]
if (workDir === undefined) throw new Error('usage: compare <work-dir>')
const lines = (file: string) => readFileSync(join(workDir, file), 'utf8').trimEnd().split('\n')
const cases = lines('cases.jsonl').map((line) => JSON.parse(line) as Case)
const algaResults = lines('alga.jsonl').map((line) => JSON.parse(line) as AlgaResult)
const seed = readFileSync(join(workDir, 'seed'), 'utf8').trim()
if (cases.length !== algaResults.length) {
  throw new Error(`${cases.length} cases but ${algaResults.length} alga results`)
}

// #######################################
// ADAPTERS TO THE LIBRARY
// #######################################

function toExpr(node: Syntax): Expr.Expr<number> {
  switch (node[0]) {
    case 'e':
      return Expr.empty()
    case 'v':
      return Expr.vertex(node[1])
    case 'o':
      return Expr.overlay(toExpr(node[1]), toExpr(node[2]))
    case 'c':
      return Expr.connect(toExpr(node[1]), toExpr(node[2]))
  }
}

function topology(graph: DirectedGraph.DirectedGraph<number>): Topology {
  return {
    vertices: [...DirectedGraph.vertexList(graph)],
    edges: DirectedGraph.edgeList(graph).map(([a, b]): [number, number] => [a, b]),
  }
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)

// #######################################
// INDEPENDENT CHECKS
// #######################################

// Independent of the library: at each step the least unplaced vertex whose predecessors are
// all placed. Returns a problem description, or undefined when `order` is exactly that.
function smallestOrderProblem({ vertices, edges }: Topology, order: number[]): string | undefined {
  if (order.length !== vertices.length) return `length ${order.length}, expected ${vertices.length}`
  const placed = new Set<number>()
  for (const [index, actual] of order.entries()) {
    const ready = vertices.filter(
      (vertex) => !placed.has(vertex) && edges.every(([a, b]) => b !== vertex || placed.has(a)),
    )
    if (!ready.includes(actual)) return `position ${index}: ${actual} is not ready`
    const least = Math.min(...ready)
    if (actual !== least) return `position ${index}: ${actual} placed before ready ${least}`
    placed.add(actual)
  }
  return undefined
}

function cycleProblem({ edges }: Topology, cycle: readonly number[]): string | undefined {
  if (cycle.length === 0) return 'empty cycle'
  if (new Set(cycle).size !== cycle.length) return 'repeats a vertex'
  if (cycle[0] !== Math.min(...cycle)) return 'does not start at its smallest vertex'
  // Each vertex's successor on the cycle; the last one wraps to the first
  const nexts = [...cycle.slice(1), ...cycle.slice(0, 1)]
  for (const [source, target] of Arr.zip(cycle, nexts)) {
    if (!edges.some(([a, b]) => a === source && b === target)) return `no edge ${source}->${target}`
  }
  return undefined
}

function isRotation(left: readonly number[], right: readonly number[]): boolean {
  return (
    left.length === right.length &&
    left.some((_, shift) => right.every((value, i) => left[(i + shift) % left.length] === value))
  )
}

// #######################################
// COMPARISON
// #######################################

// ##############################
// Tallies
// ##############################

type Mismatch = { index: number; check: string; detail: string }
const mismatches: Mismatch[] = []
const tally = {
  acyclic: 0,
  cyclic: 0,
  ordersDifferingFromAlga: 0,
  cyclesRotatedFromAlga: 0,
  cyclesDifferentFromAlga: 0,
}
const orderExamples: string[] = []
const cycleExamples: string[] = []

// ##############################
// Per-case comparison
// ##############################

for (const [index, [testCase, alga]] of Arr.zip(cases, algaResults).entries()) {
  const fail = (check: string, ours: unknown, theirs: unknown) =>
    mismatches.push({
      index,
      check,
      detail: `ours ${JSON.stringify(ours)} alga ${JSON.stringify(theirs)}`,
    })

  // Exact matches against alga
  const graph = DirectedGraph.evaluate(toExpr(testCase.expression), Order.Number)
  const table = new Map(testCase.table)
  const image = (vertex: number) => {
    const mapped = table.get(vertex)
    if (mapped === undefined) throw new Error(`case ${index}: no gmap entry for ${vertex}`)
    return mapped
  }
  const kept = new Set(testCase.kept)
  const exact: [string, Topology, Topology][] = [
    ['graph', topology(graph), alga.graph],
    ['transpose', topology(DirectedGraph.reverse(graph)), alga.transpose],
    ['induce', topology(DirectedGraph.induce(graph, (vertex) => kept.has(vertex))), alga.induce],
    ['gmap', topology(DirectedGraph.mapVertices(graph, image, Order.Number)), alga.gmap],
  ]
  for (const [check, ours, theirs] of exact) if (!same(ours, theirs)) fail(check, ours, theirs)
  const vertices = DirectedGraph.vertexList(graph)
  const neighbours: [string, (value: number) => readonly number[], number[][]][] = [
    ['postSet', (vertex) => DirectedGraph.successors(graph, vertex), alga.postSet],
    ['preSet', (vertex) => DirectedGraph.predecessors(graph, vertex), alga.preSet],
  ]
  for (const [check, query, theirs] of neighbours) {
    for (const [i, vertex] of vertices.entries()) {
      if (same(query(vertex), theirs[i])) continue
      fail(`${check} of ${vertex}`, query(vertex), theirs[i])
      break
    }
  }

  // Acyclicity, then order or cycle
  const made = DirectedAcyclicGraph.make(graph)
  if (Result.isSuccess(made) !== alga.acyclic) {
    fail('acyclic', Result.isSuccess(made), alga.acyclic)
    continue
  }
  const ours = topology(graph)
  if (Result.isSuccess(made)) {
    tally.acyclic++
    const order = [...DirectedAcyclicGraph.topologicalOrder(made.success)]
    const problem = smallestOrderProblem(ours, order)
    if (problem !== undefined)
      fail('smallest topological order', `${order} (${problem})`, alga.topSort)
    if (!('order' in alga.topSort)) fail('topSort result kind', order, alga.topSort)
    else if (!same(order, alga.topSort.order)) {
      tally.ordersDifferingFromAlga++
      if (orderExamples.length < 3) {
        orderExamples.push(
          `#${index} edges ${JSON.stringify(ours.edges)}: ours [${order}] alga [${alga.topSort.order}]`,
        )
      }
    }
  } else {
    tally.cyclic++
    const { cycle } = made.failure
    const problem = cycleProblem(ours, cycle)
    if (problem !== undefined) fail('simple cycle', `${cycle} (${problem})`, alga.topSort)
    if (!('cycle' in alga.topSort)) fail('topSort result kind', cycle, alga.topSort)
    else if (!same(cycle, alga.topSort.cycle)) {
      if (isRotation(cycle, alga.topSort.cycle)) tally.cyclesRotatedFromAlga++
      else {
        tally.cyclesDifferentFromAlga++
        if (cycleExamples.length < 3) {
          cycleExamples.push(`#${index}: ours [${cycle}] alga [${alga.topSort.cycle}]`)
        }
      }
    }
  }
}

// #######################################
// REPORT
// #######################################

console.log(
  `seed ${seed}: ${cases.length} cases (${tally.acyclic} acyclic, ${tally.cyclic} cyclic)`,
)
console.log(`exact-match failures: ${mismatches.length}`)
for (const { index, check, detail } of mismatches.slice(0, 10)) {
  console.log(`  #${index} ${check}: ${detail}`)
  console.log(`    case ${JSON.stringify(cases[index])}`)
}
console.log(`topological orders differing from alga (intended): ${tally.ordersDifferingFromAlga}`)
for (const example of orderExamples) console.log(`  ${example}`)
console.log(`cycles that are a rotation of alga's (intended): ${tally.cyclesRotatedFromAlga}`)
console.log(
  `cycles that are a different cycle from alga's (intended): ${tally.cyclesDifferentFromAlga}`,
)
for (const example of cycleExamples) console.log(`  ${example}`)
process.exitCode = mismatches.length === 0 ? 0 : 1
