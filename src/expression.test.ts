import { describe, expect, it } from 'vitest'
import * as Expr from './expression.js'
import { evaluate, mappedRelation, meaning, relation, topology } from './test-support/model.js'
import {
  drawFunction,
  expression,
  expressions,
  label,
  property,
} from './test-support/generators.js'

const render = (expression: Expr.Expr<number>): string =>
  Expr.fold(expression, {
    empty: () => 'empty',
    vertex: String,
    overlay: (left, right) => `overlay(${left},${right})`,
    connect: (from, to) => `connect(${from},${to})`,
  })

describe('expression interpretation', () => {
  it('preserves constructor grouping and direction, even when graphs are equivalent', () => {
    const expression = new Expr.Connect(
      new Expr.Overlay(new Expr.Empty<number>(), new Expr.Vertex(1)),
      new Expr.Vertex(2),
    )
    expect(render(expression)).toBe('connect(overlay(empty,1),2)')
    expect(render(Expr.overlay(Expr.empty(), Expr.empty()))).toBe('overlay(empty,empty)')
  })

  it('maps shared syntax once per occurrence, preserving its operators', () => {
    const shared = Expr.vertex(1)
    const seen: number[] = []
    const mapped = Expr.map(Expr.connect(shared, Expr.overlay(shared, Expr.vertex(2))), (value) => {
      seen.push(value)
      return value + 10
    })
    expect(seen).toEqual([1, 1, 2])
    expect(render(mapped)).toBe('connect(11,overlay(11,12))')
  })

  it('substitutes whole expressions, including empty ones', () => {
    const substituted = Expr.flatMap(Expr.connect(Expr.vertex(1), Expr.vertex(2)), (value) =>
      value === 1 ? Expr.overlay(Expr.vertex(3), Expr.vertex(4)) : Expr.empty(),
    )
    expect(render(substituted)).toBe('connect(overlay(3,4),empty)')
  })

  it('owns constructor fields while retaining reusable child expressions', () => {
    const child = new Expr.Vertex(1)
    const overlay = new Expr.Overlay(new Expr.Empty<number>(), child)
    const expression = new Expr.Connect(overlay, child)
    for (const attempt of [
      () => {
        ;(child as { value: number }).value = 9
      },
      () => {
        ;(expression as { to: Expr.Expr<number> }).to = Expr.vertex(9)
      },
      () => {
        ;(expression.from as { left: Expr.Expr<number> }).left = Expr.vertex(9)
      },
      () => {
        ;(overlay.left as { _tag: string })._tag = 'Vertex'
      },
    ]) {
      try {
        attempt()
      } catch {
        /* Frozen nodes reject mutation. */
      }
    }
    expect(render(expression)).toBe('connect(overlay(empty,1),1)')
    expect(render(child)).toBe('1')
    expect(render(Expr.overlay(expression, child))).toBe('overlay(connect(overlay(empty,1),1),1)')
  })

  it('folds a long finite construction without relying on the JS call stack', () => {
    let expression = Expr.empty<number>()
    for (let value = 0; value < 20_000; value++) {
      expression = Expr.overlay(expression, Expr.vertex(value))
    }
    expect(
      Expr.fold(expression, {
        empty: () => 0,
        vertex: () => 1,
        overlay: (left, right) => left + right,
        connect: (left, right) => left + right,
      }),
    ).toBe(20_000)
  })

  it('maps and substitutes deep right-nested overlays and connections', () => {
    // Connecting to an empty operand nests a Connect node without adding quadratic edges.
    const size = 50_000
    let expression = Expr.empty<number>()
    for (let value = 0; value < size; value++) {
      expression =
        value % 2 === 0
          ? Expr.overlay(Expr.vertex(value), expression)
          : Expr.connect(Expr.empty(), Expr.overlay(Expr.vertex(value), expression))
    }
    const sum = {
      empty: () => 0,
      vertex: (value: number) => value,
      overlay: (left: number, right: number) => left + right,
      connect: (left: number, right: number) => left + right,
    }
    const total = ((size - 1) * size) / 2
    expect(Expr.fold(expression, sum)).toBe(total)
    expect(
      Expr.fold(
        Expr.map(expression, (value) => value * 2),
        sum,
      ),
    ).toBe(2 * total)
    expect(
      Expr.fold(
        Expr.flatMap(expression, (value) => Expr.overlay(Expr.vertex(value), Expr.vertex(1))),
        sum,
      ),
    ).toBe(total + size)
  })

  it('maps and substitutes arbitrary expressions, including disappearing and merging vertices', () => {
    property((tc) => {
      const node = tc.draw(expression, 'node')
      const f = drawFunction(tc, label, 'f')
      const substitute = drawFunction(tc, expressions(2), 'substitute')
      expect(topology(evaluate(Expr.map(node, f)))).toEqual(mappedRelation(meaning(node), f))
      expect(topology(evaluate(Expr.flatMap(node, substitute)))).toEqual(meaning(node, substitute))
      expect(topology(evaluate(Expr.flatMap(node, Expr.vertex)))).toEqual(meaning(node))
      expect(topology(evaluate(Expr.flatMap(node, () => Expr.empty())))).toEqual(relation([], []))
    })
  })
})

function checkNominalExpressions() {
  // @ts-expect-error Empty nodes must come from the constructor.
  const empty: Expr.Expr<number> = { _tag: 'Empty' }
  // @ts-expect-error Vertex nodes must come from the constructor.
  const vertex: Expr.Expr<number> = { _tag: 'Vertex', value: 1 }
  // @ts-expect-error Overlay nodes must come from the constructor.
  const overlay: Expr.Expr<number> = { _tag: 'Overlay', left: Expr.empty(), right: Expr.empty() }
  // @ts-expect-error Connect nodes must come from the constructor.
  const connect: Expr.Expr<number> = { _tag: 'Connect', from: Expr.empty(), to: Expr.empty() }
  // @ts-expect-error Object spread loses the nominal constructor marker.
  const copied: Expr.Expr<number> = { ...new Expr.Vertex(1) }
  return [empty, vertex, overlay, connect, copied]
}
void checkNominalExpressions
