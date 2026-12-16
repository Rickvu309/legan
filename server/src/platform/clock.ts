export type Clock = { now(): Date }

export const systemClock: Clock = { now: () => new Date() }

export type FixedClock = Clock & { set(time: Date): void; advance(ms: number): void }

// A clock that moves only when a test moves it.
export function fixedClock(start: Date = new Date('2026-01-01T00:00:00.000Z')): FixedClock {
  let time = start.getTime()
  return {
    now: () => new Date(time),
    set: next => {
      time = next.getTime()
    },
    advance: ms => {
      time += ms
    },
  }
}
