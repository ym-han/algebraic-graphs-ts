import type { Order } from 'effect'

/** Returns the comparator-equal position in a sorted vertex array, or -1. */
export function indexOf<A>(vertices: readonly A[], value: A, compare: Order.Order<A>): number {
  let low = 0
  let high = vertices.length - 1
  while (low <= high) {
    const middle = (low + high) >>> 1
    // oxlint-disable-next-line typescript/no-non-null-assertion -- low <= middle <= high < length
    const ordering = compare(vertices[middle]!, value)
    if (ordering === 0) return middle
    if (ordering < 0) low = middle + 1
    else high = middle - 1
  }
  return -1
}
