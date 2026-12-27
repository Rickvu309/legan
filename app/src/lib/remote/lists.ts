import { accessAfter, visibilityAfter } from './access.ts'
import { same } from './records.ts'
import type { Data } from './records.ts'
import { isData } from './stored.ts'

export type Entry = Data & { id: string }

export type EntryEdit = { id: string; from: Entry; to: Entry }

export type ListChange = { added: Entry[]; gone: string[]; changed: EntryEdit[] }

const isEntry = (item: unknown): item is Entry => isData(item) && typeof item['id'] === 'string'

export const isList = (value: unknown): value is Entry[] => Array.isArray(value) && value.every(isEntry)

export const entriesOf = (data: Data | null | undefined): Entry[] => (Array.isArray(data?.['value']) ? (data['value'] as unknown[]).filter(isEntry) : [])

const without = (list: readonly Entry[], ids: ReadonlySet<string>): Entry[] => list.filter(item => !ids.has(item.id))

const idsOf = (list: readonly Entry[]): Set<string> => new Set(list.map(item => item.id))

export function listChange(before: readonly Entry[], after: readonly Entry[]): ListChange {
  const known = new Map(before.map(item => [item.id, item]))
  return {
    added: without(after, idsOf(before)),
    gone: without(before, idsOf(after)).map(item => item.id),
    changed: after.flatMap(to => {
      const from = known.get(to.id)
      return from && !same(from, to) ? [{ id: to.id, from, to }] : []
    }),
  }
}

export function withoutGone({ added, gone, changed }: ListChange, later: readonly string[]): ListChange {
  const ids = new Set(later)
  return { added: without(added, ids), gone, changed: changed.filter(({ id }) => !ids.has(id)) }
}

export const doesNothing = ({ added, gone, changed }: ListChange): boolean => !added.length && !gone.length && !changed.length

const repliesOf = (item: Entry): Entry[] => (isList(item['replies']) ? item['replies'] : [])

const peopleOf = (reactions: unknown, emoji: string): unknown[] => {
  const people = isData(reactions) ? reactions[emoji] : null
  return Array.isArray(people) ? people : []
}

function reacted(now: unknown, from: unknown, to: unknown): Data {
  const next: Data = isData(now) ? { ...now } : {}
  for (const emoji of new Set([from, to].filter(isData).flatMap(Object.keys))) {
    const [before, after] = [peopleOf(from, emoji), peopleOf(to, emoji)]
    const kept = peopleOf(now, emoji).filter(who => after.includes(who) || !before.includes(who))
    next[emoji] = [...kept, ...after.filter(who => !before.includes(who) && !kept.includes(who))]
  }
  return next
}

function commented(now: unknown, from: unknown, to: unknown): unknown {
  const lists = [now, from, to].map(list => list ?? [])
  if (!lists.every(isList)) return to
  const [here, before, after] = lists.map(list => list.toReversed())
  return changedList(here!, listChange(before!, after!)).toReversed()
}

const NEWEST_FIRST = ['comments', 'activity']
const LISTS = ['labels', 'files', 'links', 'resources', 'milestones', 'projects', 'members', 'teams', 'fields', 'value']

const WORDS = ['name', 'label', 'placeholder', 'text']

function nameOf(field: string, item: unknown): string {
  if (!isData(item)) return JSON.stringify(item)
  const id = item['id'] ?? item['fileId']
  return JSON.stringify(id === undefined ? Object.entries(item).toSorted(([x], [y]) => x.localeCompare(y)) : field === 'value' ? [item['kind'], id] : [id])
}

function named(field: string, list: unknown): Map<string, unknown> {
  const out = new Map<string, unknown>()
  for (const item of Array.isArray(list) ? (list as unknown[]) : []) {
    const name = nameOf(field, item)
    let n = 0
    while (out.has(`${name} ${n}`)) n++
    out.set(`${name} ${n}`, item)
  }
  return out
}

function listAfter(field: string, now: unknown, from: unknown, to: unknown): unknown {
  if (!Array.isArray(to) || same(now ?? [], from ?? [])) return to
  const [there, was, is] = [named(field, now), named(field, from), named(field, to)]
  const reworded = (list: Map<string, unknown>, name: string): boolean => {
    const [item, start] = [list.get(name), was.get(name)]
    return isData(item) && isData(start) && WORDS.some(word => !same(item[word], start[word]))
  }
  const kept = [...there.keys()].filter(name => is.has(name) || !was.has(name) || reworded(there, name))
  const added = [...is.keys()].filter(name => !there.has(name) && (!was.has(name) || reworded(is, name)))
  const lead = [...is.keys()].findIndex(name => was.has(name))
  const first = new Set([...is.keys()].slice(0, Math.max(lead, 0)))
  return [...added.filter(name => first.has(name)), ...kept, ...added.filter(name => !first.has(name))].map(name => {
    const [item, start, end] = [there.get(name), was.get(name), is.get(name)]
    return isData(item) && isData(start) && isData(end) ? changedEntry(item as Entry, start as Entry, end as Entry) : item ?? end
  })
}

function changedEntry(now: Entry, from: Entry, to: Entry): Entry {
  const next = { ...now }
  for (const field of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (field === 'access') next[field] = accessAfter(now[field], from[field], to[field])
    if (field === 'access' || same(from[field], to[field])) continue
    if (field === 'replies') next[field] = changedList(repliesOf(now), listChange(repliesOf(from), repliesOf(to)))
    else if (field === 'reactions') next[field] = reacted(now[field], from[field], to[field])
    else if (field === 'visibility') next[field] = visibilityAfter(now[field], from[field], to[field])
    else if (LISTS.includes(field)) next[field] = listAfter(field, now[field], from[field], to[field])
    else if (NEWEST_FIRST.includes(field)) next[field] = commented(now[field], from[field], to[field])
    else if (to[field] === undefined) delete next[field]
    else next[field] = to[field]
  }
  return next
}

export function fieldsAfter(data: Data, id: string, did: ListChange, fields: readonly string[]): Data {
  const [next] = changedList([{ ...data, id }], did)
  return Object.fromEntries(fields.map(field => [field, next![field]]))
}

function afterDelete({ from, to }: EntryEdit): Entry[] {
  return listChange(repliesOf(from), repliesOf(to)).added.map(reply => ({ ...reply, kind: 'comment', replies: [] }))
}

export function changedList(list: readonly Entry[], { added, gone, changed }: ListChange): Entry[] {
  const there = idsOf(list)
  const byId = new Map(changed.map(one => [one.id, one]))
  const left = without(list, new Set(gone)).map(item => {
    const change = byId.get(item.id)
    return change ? changedEntry(item, change.from, change.to) : item
  })
  const alone = changed.filter(one => !there.has(one.id)).flatMap(afterDelete)
  return [...left, ...without([...alone, ...added], there)]
}

export type Said = { what: 'comment' | 'edit'; entry: Entry }

const isComment = ({ kind, who }: Entry): boolean => kind === 'comment' && who !== 'legan'

export function saidIn({ added, changed }: ListChange): Said[] {
  const comment = (entry: Entry): Said => ({ what: 'comment', entry })
  return [
    ...added.filter(isComment).map(comment),
    ...changed.flatMap(({ from, to }) => [
      ...(isComment(to) && !same(from['text'], to['text']) ? [{ what: 'edit' as const, entry: to }] : []),
      ...listChange(repliesOf(from), repliesOf(to)).added.map(comment),
    ]),
  ]
}

export function unsaid(said: readonly Said[], later: readonly ListChange[]): Said[] {
  return said.flatMap(({ what, entry }) => {
    if (later.some(({ gone }) => gone.includes(entry.id))) return []
    const newer = later.flatMap(({ changed }) => changed).filter(one => one.id === entry.id).at(-1)?.to
    return newer && what === 'edit' && !same(newer['text'], entry['text']) ? [] : [{ what, entry: newer ?? entry }]
  })
}

function ownReactions(from: unknown, to: unknown): [Data, Data] {
  const [before, after]: [Data, Data] = [{}, {}]
  for (const emoji of new Set([from, to].filter(isData).flatMap(Object.keys))) {
    const [was, is] = [peopleOf(from, emoji), peopleOf(to, emoji)]
    const [off, on] = [was.filter(who => !is.includes(who)), is.filter(who => !was.includes(who))]
    if (off.length || on.length) [before[emoji], after[emoji]] = [off, on]
  }
  return [before, after]
}

export function ownEdit({ id, from, to }: EntryEdit, short: (value: unknown) => unknown): EntryEdit | null {
  const known = { id, kind: to['kind'], who: to['who'] }
  const [before, after]: [Entry, Entry] = [{ ...known }, { ...known }]
  if (!same(from['text'], to['text'])) {
    before['text'] = short(from['text'])
    Object.assign(after, { text: to['text'], ...(to['edited'] !== undefined && { edited: to['edited'] }) })
  }
  const { added, gone } = listChange(repliesOf(from), repliesOf(to))
  if (added.length || gone.length) [before['replies'], after['replies']] = [gone.map(reply => ({ id: reply })), added]
  const [off, on] = ownReactions(from['reactions'], to['reactions'])
  if (Object.keys(on).length) [before['reactions'], after['reactions']] = [off, on]
  return Object.keys(after).length > Object.keys(known).length ? { id, from: before, to: after } : null
}

export function linesOf({ id, to }: EntryEdit): Entry[] {
  const words = [...(to['text'] === undefined ? [] : [{ id, kind: to['kind'], who: to['who'], text: to['text'] }]), ...repliesOf(to)]
  return words.length ? words : [{ id, kind: 'reaction' }]
}

export function withoutText({ id, from, to }: EntryEdit): EntryEdit | null {
  const [{ text: _was, ...before }, { text: _is, edited: _edited, ...after }] = [from, to]
  return after['replies'] || after['reactions'] ? { id, from: before as Entry, to: after as Entry } : null
}
