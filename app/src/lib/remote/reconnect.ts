const FIRST_MS = 500
const QUICK_MS = 2000
const QUICK_TRIES = 30
const LONG_OUTAGE_MS = 10_000
const HIDDEN_MS = 30_000

export const pageHidden = (): boolean => globalThis.document?.visibilityState === 'hidden'

export function reconnectDelay(attempt: number, random: () => number = Math.random, hidden: boolean = pageHidden()): number {
  const cap = hidden ? HIDDEN_MS : attempt < QUICK_TRIES ? QUICK_MS : LONG_OUTAGE_MS
  return Math.min(cap, FIRST_MS * 2 ** attempt) * (0.75 + random() * 0.5)
}
