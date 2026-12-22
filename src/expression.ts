import * as Algebra from './algebra.js'
import { assertNever } from './internal/assert-never.js'

/** Immutable graph syntax; vertex payloads remain caller-owned values. */
export class Empty<A = never> {
  declare private readonly expressionNode: void
  readonly _tag = 'Empty'
  // Type-only covariance: empty expressions contain no actual vertex payload.
  declare readonly _A?: A

  constructor() {
    Object.freeze(this)
  }
}

export class Vertex<A> {
  declare private readonly expressionNode: void
  readonly _tag = 'Vertex'

  constructor(readonly value: A) {
    Object.freeze(this)
  }
}

export class Overlay<A> {
  declare private readonly expressionNode: void
  readonly _tag = 'Overlay'

  constructor(
    readonly left: Expr<A>,
    readonly right: Expr<A>,
  ) {
    Object.freeze(this)
  }
}

export class Connect<A> {
  declare private readonly expressionNode: void
  readonly _tag = 'Connect'

  constructor(
    readonly from: Expr<A>,
    readonly to: Expr<A>,
  ) {
    Object.freeze(this)
  }
}

/**
 * A graph expression: the tree of operations that builds a graph, not the
 * graph itself. Evaluating it may produce cycles or self-loops, and the same
 * vertex may appear several times in the tree.
 */
export type Expr<A> = Empty<A> | Vertex<A> | Overlay<A> | Connect<A>

export function empty<A = never>(): Expr<A> {
  return new Empty<A>()
}

export function vertex<A>(value: A): Expr<A> {
  return new Vertex(value)
}

export function overlay<A>(left: Expr<A>, right: Expr<A>): Expr<A> {
  return new Overlay(left, right)
}

export function connect<A>(from: Expr<A>, to: Expr<A>): Expr<A> {
  return new Connect(from, to)
}

export function algebra<A>(): Algebra.Algebra<A, Expr<A>> {
  return { empty, vertex, overlay, connect }
}

/**
 * Interpret finite syntax in left-to-right occurrence order, without recursive
 * calls. Shared subexpressions are visited each time they occur in the syntax.
 */
export function fold<A, G>(expression: Expr<A>, interpreter: Algebra.Algebra<A, G>): G {
  type Branch = Overlay<A> | Connect<A>
  type Frame =
    | { readonly _tag: 'Left'; readonly node: Branch }
    | { readonly _tag: 'Right'; readonly node: Branch; readonly left: G }

  const stack: Frame[] = []
  let current = expression
  outer: while (true) {
    let value: G
    switch (current._tag) {
      case 'Empty':
        value = interpreter.empty()
        break
      case 'Vertex':
        value = interpreter.vertex(current.value)
        break
      case 'Overlay':
        stack.push({ _tag: 'Left', node: current })
        current = current.left
        continue
      case 'Connect':
        stack.push({ _tag: 'Left', node: current })
        current = current.from
        continue
      default:
        return assertNever(current)
    }

    while (true) {
      const frame = stack.pop()
      if (frame === undefined) return value
      switch (frame._tag) {
        case 'Left':
          stack.push({ _tag: 'Right', node: frame.node, left: value })
          switch (frame.node._tag) {
            case 'Overlay':
              current = frame.node.right
              break
            case 'Connect':
              current = frame.node.to
              break
            default:
              return assertNever(frame.node)
          }
          continue outer
        case 'Right':
          switch (frame.node._tag) {
            case 'Overlay':
              value = interpreter.overlay(frame.left, value)
              break
            case 'Connect':
              value = interpreter.connect(frame.left, value)
              break
            default:
              return assertNever(frame.node)
          }
          continue
        default:
          return assertNever(frame)
      }
    }
  }
}

/** Map each vertex occurrence; this may identify previously distinct vertices. */
export function map<A, B>(expression: Expr<A>, mapVertex: (value: A) => B): Expr<B> {
  return fold(expression, { ...algebra<B>(), vertex: (value: A) => vertex(mapVertex(value)) })
}

/** Substitute an expression for each vertex occurrence. */
export function flatMap<A, B>(expression: Expr<A>, mapVertex: (value: A) => Expr<B>): Expr<B> {
  return fold(expression, { ...algebra<B>(), vertex: mapVertex })
}

export function edge<A>(source: A, target: A): Expr<A> {
  return Algebra.edge(algebra<A>(), source, target)
}

export function vertices<A>(values: Iterable<A>): Expr<A> {
  return Algebra.vertices(algebra<A>(), values)
}

export function edges<A>(values: Iterable<readonly [A, A]>): Expr<A> {
  return Algebra.edges(algebra<A>(), values)
}

export function path<A>(values: Iterable<A>): Expr<A> {
  return Algebra.path(algebra<A>(), values)
}
