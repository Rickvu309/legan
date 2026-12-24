import type { VersionCheck, VersionChecks } from '../../../../shared/index.ts'

export const CHECKS_FILE = 'checks.json'
export const CHECKS_FILE_BYTES = 200_000
export const MAX_CHECKS = 30

const CHARS: Readonly<Record<keyof VersionCheck, number>> = { says: 500, where: 100, source: 300, quote: 600 }
const UNSEEN = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gu
const NOT_RUN: VersionChecks = { ran: false }

const fields = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const cut = (text: string, chars: number) => (text.length > chars ? `${text.slice(0, chars - 1).toWellFormed().trimEnd()}…` : text)
const plain = (value: unknown, chars: number) => (typeof value === 'string' ? cut(value.toWellFormed().replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim(), chars) : '')

function checkOf(value: unknown): VersionCheck[] {
  const given = fields(value)
  const check = { says: plain(given['says'], CHARS.says), where: plain(given['where'], CHARS.where), source: plain(given['source'], CHARS.source), quote: plain(given['quote'], CHARS.quote) }
  return check.says && check.source ? [check] : []
}

export function readChecks(bytes: Uint8Array | null): VersionChecks {
  if (!bytes || bytes.byteLength > CHECKS_FILE_BYTES) return NOT_RUN
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return NOT_RUN
  }
  const listed = fields(parsed)['checks']
  if (!Array.isArray(listed)) return NOT_RUN
  const entries = listed.flatMap(checkOf).slice(0, MAX_CHECKS)
  return listed.length > 0 && entries.length === 0 ? NOT_RUN : { ran: true, entries }
}
