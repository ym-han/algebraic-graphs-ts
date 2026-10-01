/** Marks an unreachable branch over an exhaustively handled closed domain. */
export function assertNever(value: never): never {
  throw new TypeError(`Unexpected value: ${JSON.stringify(value)}`)
}
