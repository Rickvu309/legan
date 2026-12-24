import type { VersionCheck, VersionChecks } from '../../../../shared/index.ts'

export const CHECKS_FILE = 'checks.json'
export const CHECKS_FILE_BYTES = 200_000
export const MAX_CHECKS = 30
export const ASKED_CHECKS = 8

const CHARS: Readonly<Record<keyof VersionCheck, number>> = { says: 500, where: 100, source: 300, quote: 600 }
const UNSEEN = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gu
const NOT_RUN: VersionChecks = { ran: false }

const fields = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const cut = (text: string, chars: number) => (text.length > chars ? `${text.slice(0, chars - 1).toWellFormed().trimEnd()}…` : text)
const plain = (value: unknown, chars: number) => (typeof value === 'string' ? cut(value.toWellFormed().replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim(), chars) : '')

const withCells = (value: unknown) => (typeof value === 'string' ? value.replaceAll('\t', ' | ') : value)

function checkOf(value: unknown, copies: readonly string[]): VersionCheck[] {
  const given = fields(value)
  const named = (text: unknown) => (typeof text === 'string' ? copies.reduce((out, path) => [`${path}.txt`, `${path.split('/').at(-1)}.txt`].reduce((now, copy) => now.replaceAll(copy, path.split('/').at(-1) ?? path), out), text) : text)
  const check = { says: plain(named(given['says']), CHARS.says), where: plain(named(given['where']), CHARS.where), source: plain(named(given['source']), CHARS.source), quote: plain(withCells(given['quote']), CHARS.quote) }
  return check.says && check.source ? [check] : []
}

export function readChecks(bytes: Uint8Array | null, copies: readonly string[] = []): VersionChecks {
  if (!bytes || bytes.byteLength > CHECKS_FILE_BYTES) return NOT_RUN
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return NOT_RUN
  }
  const listed = fields(parsed)['checks']
  if (!Array.isArray(listed)) return NOT_RUN
  const entries = listed.flatMap(value => checkOf(value, copies)).slice(0, MAX_CHECKS)
  return listed.length > 0 && entries.length === 0 ? NOT_RUN : { ran: true, entries }
}
