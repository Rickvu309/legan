import type { PendingEntry } from './client.ts'
import { ORDER, VALUES } from './keys.ts'
import type { Change, Data } from './records.ts'
import type { KeptChange } from './stored.ts'

const ISSUES = 'issues'
const WORDS: readonly string[] = ['activity', 'auditLog']

export const isNewIssue = ({ m, again }: Pick<PendingEntry, 'm' | 'again'>): boolean => m.op === 'put' && m.collection === ISSUES && (!!again || m.baseRev === 0)

export const isKeptIssue = (kept: Pick<KeptChange, 'op' | 'collection'>): boolean => kept.op === 'put' && kept.collection === ISSUES

export function namedIn({ collection, id, data }: Pick<Change, 'collection' | 'id'> & { data?: Data | undefined }): string[] {
  if (collection === VALUES || collection === ORDER) return []
  return [id, ...Object.values(data ?? {}).flat()].filter(value => typeof value === 'string')
}

export const belongsTo = (entry: PendingEntry, issue: PendingEntry): boolean => entry.apart?.[issue.m.id] === issue.apart?.[issue.m.id]

const names = (entry: PendingEntry, issue: PendingEntry): boolean => entry !== issue && namedIn(entry.m).includes(issue.m.id) && belongsTo(entry, issue)

function behind(issue: PendingEntry, made: readonly PendingEntry[]): Set<PendingEntry> {
  const group = new Set([issue])
  for (const one of group) for (const other of made) if (names(other, one)) group.add(other)
  return group
}

export function beforeItsIssue(pending: readonly PendingEntry[]): (entry: PendingEntry) => boolean {
  const made = pending.filter(isNewIssue)
  if (!made.length) return () => false
  const place = new Map(pending.map((entry, i) => [entry, i]))
  return entry => made.some(issue => {
    if (!names(entry, issue)) return false
    if (place.get(issue)! < place.get(entry)!) return true
    return entry.rk !== issue.rk && !(isNewIssue(entry) && behind(entry, made).has(issue))
  })
}

export function groupOf(entry: PendingEntry, pending: readonly PendingEntry[], itemOf: (entry: PendingEntry) => KeptChange): { deleted: boolean; entries: PendingEntry[]; follow: KeptChange[] } {
  const group = new Map([...behind(entry, pending.filter(e => e === entry || (!e.sent && isNewIssue(e))))].map(issue => [issue.m.id, issue]))
  const entries: PendingEntry[] = []
  let deleted = false
  let follow: KeptChange[] = []
  for (const e of pending) {
    if (e === entry || e.sent || !namedIn(e.m).some(id => group.has(id) && belongsTo(e, group.get(id)!))) continue
    entries.push(e)
    if (e.m.op === 'delete') {
      const { collection, id } = e.m
      if (collection === ISSUES && id === entry.m.id) deleted = true
      follow = follow.filter(kept => !(kept.record === id && (kept.collection === collection || WORDS.includes(kept.collection))) && !(WORDS.includes(kept.collection) && kept.data['issue'] === id))
      if (collection === ISSUES && id !== entry.m.id) group.delete(id)
      continue
    }
    if (isNewIssue(e)) group.set(e.m.id, e)
    follow.push(itemOf(e))
  }
  return { deleted, entries, follow }
}

export function renumbered(list: readonly KeptChange[], next: (team: string | null, from: string) => string): KeptChange[] {
  const numbers = new Map<string, string>()
  for (const kept of list) if (isKeptIssue(kept)) numbers.set(kept.record, next((kept.data['team'] as string | undefined) ?? null, kept.record))
  const swap = (value: string): string => numbers.get(value) ?? value
  const deep = (value: unknown): unknown => {
    if (typeof value === 'string') return numbers.has(value) ? swap(value) : value.split(' ').map(swap).join(' ')
    if (Array.isArray(value)) return value.map(deep)
    return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deep(v)])) : value
  }
  const flat = (value: unknown): unknown => {
    if (typeof value === 'string') return swap(value)
    return Array.isArray(value) ? value.map(one => (typeof one === 'string' ? swap(one) : one)) : value
  }
  return list.map(kept => ({ ...kept, record: swap(kept.record), data: Object.fromEntries(Object.entries(kept.data).map(([k, v]) => [k, (WORDS.includes(kept.collection) ? deep : flat)(v)])) }))
}

export function withoutIssue(follow: readonly KeptChange[], id: string): KeptChange[] {
  return follow.flatMap(kept => {
    if (kept.record === id || (WORDS.includes(kept.collection) && kept.data['issue'] === id)) return []
    const names = (value: unknown) => value === id || (Array.isArray(value) && value.includes(id))
    if (!Object.values(kept.data).some(names)) return [kept]
    const rest = Object.entries(kept.data).flatMap(([field, value]) => (!names(value) ? [[field, value]] : Array.isArray(value) ? [[field, value.filter(one => one !== id)]] : kept.op === 'put' ? [[field, null]] : []))
    return rest.length ? [{ ...kept, data: Object.fromEntries(rest) as Data }] : []
  })
}

export function staying(follow: readonly KeptChange[], id: string): { issues: string[]; documents: number } {
  const left = withoutIssue(follow, id).filter(kept => kept.op === 'put')
  return { issues: left.filter(isKeptIssue).map(kept => kept.record), documents: left.filter(kept => kept.collection === 'documents').length }
}
