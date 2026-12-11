/* oxlint-disable typescript/no-non-null-assertion -- indices stay within the heap by construction */
/**
 * A binary min-heap of numbers.
 *
 * Assumes no NaN, which would break the ordering.
 * Both operations move a hole: a slot
 * whose stored value is stale and where the moving item will
 * finally be written.
 */
export class MinHeap {
  readonly #items: number[] = []

  push(item: number): void {
    const items = this.#items
    let index = items.push(item) - 1
    // Invariants, where items[index] is the hole:
    // - heap order holds everywhere except between the hole and its parent
    // - the hole's parent and item are both <= the hole's children
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (items[parent]! <= item) break
      items[index] = items[parent]!
      index = parent
    }
    items[index] = item
  }

  pop(): number | undefined {
    const items = this.#items
    const top = items[0]
    const last = items.pop()
    if (items.length === 0 || last === undefined) return top
    // Sift the former last item down from the root until heap order holds.
    // An undefined read means past the end: the heap holds only numbers.
    // Invariants, where items[index] is the hole:
    // - heap order holds everywhere except between the hole and its children
    // - the hole's parent is <= the hole's children, and <= last
    let index = 0
    let childIndex = 1
    let child = items[childIndex]
    while (child !== undefined) {
      const right = items[childIndex + 1]
      if (right !== undefined && right < child) {
        childIndex++
        child = right
      }
      if (child >= last) break
      items[index] = child
      index = childIndex
      childIndex = 2 * index + 1
      child = items[childIndex]
    }
    items[index] = last
    return top
  }
}
