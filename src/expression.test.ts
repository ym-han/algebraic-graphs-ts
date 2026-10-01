import { describe, expect, it } from 'vitest'
import * as Expr from './expression.js'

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
})
