import type { VersionCheck, VersionChecks } from '../../../../shared/index.ts'
import { cut } from '../../platform/index.ts'

export const CHECKS_FILE = 'checks.json'
export const CHECKS_FILE_BYTES = 200_000
export const MAX_CHECKS = 30
export const ASKED_CHECKS = 8

const CHARS: Readonly<Record<keyof VersionCheck, number>> = { says: 500, where: 100, source: 300, quote: 600 }
const UNSEEN = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gu
const NOT_RUN: VersionChecks = { ran: false }

export const fieldsOf = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const shortened = (text: string, chars: number) => (text.length > chars ? `${cut(text, chars - 1).trimEnd()}…` : text)
export const plain = (value: unknown, chars: number) => (typeof value === 'string' ? shortened(value.toWellFormed().replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim(), chars) : '')

const withCells = (value: unknown) => (typeof value === 'string' ? value.replaceAll('\t', ' | ') : value)

function checkOf(value: unknown, named: (text: unknown) => unknown): VersionCheck | null {
  const given = fieldsOf(value)
  if (!plain(given['says'], CHARS.says) || !plain(given['source'], CHARS.source)) return null
  const check = { says: plain(named(given['says']), CHARS.says), where: plain(named(given['where']), CHARS.where), source: plain(named(given['source']), CHARS.source), quote: plain(withCells(given['quote']), CHARS.quote) }
  return check.says && check.source ? check : null
}

export function listIn(bytes: Uint8Array | null, key: 'checks' | 'issues'): unknown[] | null {
  if (!bytes || bytes.byteLength > CHECKS_FILE_BYTES) return null
  try {
    const listed = fieldsOf(JSON.parse(new TextDecoder().decode(bytes)))[key]
    return Array.isArray(listed) ? listed : null
  } catch {
    return null
  }
}

export function readChecks(bytes: Uint8Array | null, copies: readonly string[] = []): VersionChecks {
  const listed = listIn(bytes, 'checks')
  if (!listed) return NOT_RUN
  const names = copies.map(path => {
    const name = path.split('/').at(-1) ?? path
    return { path: `${path}.txt`, file: `${name}.txt`, name }
  })
  const named = (text: unknown) => {
    if (typeof text !== 'string' || !text.includes('.txt')) return text
    return names.reduce((out, { path, file, name }) => out.replaceAll(path, () => name).replaceAll(file, () => name), text)
  }
  const entries: VersionCheck[] = []
  for (const value of listed) {
    const check = checkOf(value, named)
    if (check) entries.push(check)
    if (entries.length === MAX_CHECKS) break
  }
  return listed.length > 0 && entries.length === 0 ? NOT_RUN : { ran: true, entries }
}
