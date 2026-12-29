import { setImmediate as nextTurn } from 'node:timers/promises'

export const CHARS_A_TURN = 200_000

export function resting(): (text: string | null) => Promise<void> {
  let read = 0
  return async text => {
    const more = text?.length ?? 0
    if (read && read + more > CHARS_A_TURN) {
      await nextTurn()
      read = 0
    }
    read += more
  }
}
