import { randomInt, timingSafeEqual } from 'node:crypto'
import { sha256 } from './secrets.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const MAX_CODE_TRIES = 5

export const CODE_TTL: number = 10 * MINUTE

export type SendLimit = { window: number; max: number }
export const MAIL_LIMITS: readonly SendLimit[] = [
  { window: MINUTE, max: 1 },
  { window: HOUR, max: 5 },
]

export const newCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0')
export const codeHash = (id: string, code: string): Buffer => sha256(`${id}:${code}`)
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)

export type Tried = 'right' | 'wrong' | 'last_wrong' | 'spent' | 'malformed'

export const isSpent = (tries: number): boolean => tries >= MAX_CODE_TRIES

export function tryCode({ id, code_hash, tries }: { id: string; code_hash: Buffer; tries: number }, typed: string): Tried {
  if (isSpent(tries)) return 'spent'
  const code = typed.trim()
  if (!/^\d{6}$/.test(code)) return 'malformed'
  if (same(codeHash(id, code), code_hash)) return 'right'
  return isSpent(tries + 1) ? 'last_wrong' : 'wrong'
}

export function retryAfter(times: Date[], limits: readonly SendLimit[], now: number): number {
  let wait = 0
  for (const { window, max } of limits) {
    const inside = times.filter(time => now - time.getTime() < window)
    const blocking = inside[max - 1]
    if (blocking) wait = Math.max(wait, blocking.getTime() + window - now)
  }
  return Math.ceil(wait / 1000)
}
