import { isDeepStrictEqual } from 'node:util'
import type { IssueStatusLabel } from '../../../../shared/index.ts'
import type { Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Rule } from './documentWrites.ts'
import type { Mutation, Policy, Reader } from './index.ts'
import { isRecordId } from './mutate.ts'
import { allowedWeb } from './recordAccess.ts'
import { readOne } from './read.ts'
import { personIn, placeRolesIn, storedPerson } from './reading.ts'
import { ACTIVITY_COLLECTION, ISSUES_COLLECTION } from './work.ts'

type Data = Readonly<Record<string, unknown>>
type Members = Awaited<ReturnType<IdentityHandle['membersIn']>>
type Actor = { mine: (value: unknown) => boolean; name: string; moderator: boolean }
const missing = { refused: 'not_found' } as const
const forbidden = { refused: 'forbidden' } as const
export const statusLabels = Object.keys({ Triage: true, Backlog: true, Todo: true, 'In Progress': true, 'In Review': true, Done: true, Canceled: true } satisfies Record<IssueStatusLabel, true>)
const events = new Set<unknown>(statusLabels.map(label => `changed status to ${label}`))
const isData = (value: unknown): value is Data => !!value && typeof value === 'object' && !Array.isArray(value)
const absent = (value: unknown) => value === undefined || value === null
const same = (a: unknown, b: unknown) => isDeepStrictEqual(a ?? null, b ?? null)
const without = (row: Data, fields: string[]) => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)))

function reactionsOf(value: unknown, { mine }: Actor) {
  if (!isData(value)) return absent(value) ? {} : null
  const others: [string, string[]][] = []
  for (const [emoji, people] of Object.entries(value)) {
    if (!Array.isArray(people) || !people.every(isRecordId) || new Set(people).size !== people.length) return null
    const kept = people.filter(one => !mine(one))
    if (kept.length) others.push([emoji, kept.toSorted()])
  }
  return Object.fromEntries(others)
}

function ownReactions(before: Data | null, after: Data, actor: Actor) {
  if (same(before?.['reactions'], after['reactions'])) return true
  const wanted = reactionsOf(after['reactions'], actor)
  return wanted && same(wanted, reactionsOf(before?.['reactions'], actor))
}

function repliesOf(value: unknown) {
  const result = new Map<string, Data>()
  if (absent(value)) return result
  if (!Array.isArray(value)) return null
  for (const reply of value) {
    if (!isData(reply) || !isRecordId(reply['id']) || result.has(reply['id'])) return null
    result.set(reply['id'], reply)
  }
  return result
}

function replies(before: Data | null, after: Data, actor: Actor) {
  const old = repliesOf(before?.['replies'])
  const next = repliesOf(after['replies'])
  if (!old || !next) return null
  for (const [id, reply] of old) {
    if (!next.has(id) && !actor.moderator && !actor.mine(reply['who'])) return null
  }
  for (const [id, reply] of next) {
    const previous = old.get(id)
    if (same(previous, reply)) continue
    if (!actor.mine(reply['who']) || (previous && !actor.mine(previous['who']))) return null
    next.set(id, { ...reply, who: actor.name })
  }
  return [...next.values()]
}

const received = (data: Data) => !!(data['source'] || data['delivery'])
const serverFields = ['run', 'session', 'source', 'delivery']
const core = (data: Data) => without(data, ['reactions', 'replies'])

function comment(before: Data | null, after: Data, actor: Actor): Data | null {
  if (after['kind'] !== 'comment' || (before && before['kind'] !== 'comment')) return null
  if (before && received(before) && before['who'] === null && before['unsent'] === true && absent(after['unsent'])) {
    return same(without(before, ['unsent']), without(after, ['unsent'])) ? after : null
  }
  if (serverFields.some(key => !same(before?.[key], after[key]))) return null
  const own = actor.mine(after['who']) && (!before || (!received(before) && actor.mine(before['who'])))
  if (!own && (!before || !same(core(before), core(after)))) return null
  if (!ownReactions(before, after, actor)) return null
  const result = own ? { ...after, who: actor.name } : after
  if (same(before?.['replies'], after['replies'])) return result
  const wanted = replies(before, after, actor)
  return wanted && { ...result, replies: wanted }
}

function reviewers(data: Data | null) {
  const rows = data?.['reviewers'] ?? []
  if (!Array.isArray(rows)) return null
  const people = new Set<string>()
  for (const row of rows) {
    if (!isData(row) || !isRecordId(row['person'])) return null
    people.add(row['person'])
  }
  return people
}

export const isNewItem = (m: Mutation) => m.collection === ISSUES_COLLECTION && m.op === 'put' && m.baseRev === 0

export const isItem = (collection: string) => collection === ISSUES_COLLECTION || collection === ACTIVITY_COLLECTION

export function itemWritesIn(tx: Tx, reader: Reader, role: Members[number]['role'], members: Members, messages: Map<string, string>) {
  const { workspace, person } = reader
  const roles = new Map<string, Pick<Members[number], 'person' | 'role'>>(members.map(member => [member.person, member]))
  roles.set(person, { person, role })
  const actor = { mine: (id: unknown) => personIn(workspace, id) === person, name: storedPerson(workspace, person), moderator: role === 'Owner' || role === 'Admin' }
  let places: ReturnType<typeof placeRolesIn> | undefined
  const load = () => (places ??= placeRolesIn(tx, workspace))
  const loaded = new Map<string, Data | null>()
  const read = async (collection: string, id: unknown) => {
    if (!isRecordId(id)) return null
    const key = collection + '\0' + id
    if (!loaded.has(key)) loaded.set(key, (await readOne(tx, workspace, collection, id))?.data ?? null)
    return loaded.get(key)
  }
  const reads = async (id: unknown, data: Data) => {
    if (typeof id !== 'string') return false
    const member = roles.get(personIn(workspace, id))
    return !!member && (await load())({ workspace, person: member.person }, member.role).answerFor(ISSUES_COLLECTION, data) === true
  }
  const open = async (id: unknown) => {
    const data = await read(ISSUES_COLLECTION, id)
    return !!data && reads(person, data)
  }
  const canReadDocument = async (id: unknown) => {
    const document = await read('documents', id)
    return !!document && !!(await load())(reader, role).documentRole(document)
  }
  const refuse = (m: Mutation, message: string) => {
    messages.set(m.mutationId, message)
    return forbidden
  }

  async function item(m: Mutation, before: Data | null, after: Data) {
    const moved = !before || ['team', 'project', 'importedPrivate'].some(key => before[key] !== after[key])
    if (moved && (!await reads(person, after)
      || (after['team'] !== null && !await read('teams', after['team']))
      || (!absent(after['project']) && !await read('projects', after['project'])))) {
      return before ? refuse(m, 'You can’t move this item to the new place.') : missing
    }
    if (!absent(after['parent']) && after['parent'] !== before?.['parent'] && !await open(after['parent'])) return missing
    if (before ? !same(before['creator'], after['creator']) : !absent(after['creator']) && !actor.mine(after['creator'])) return forbidden
    if (!ownReactions(before, after, actor)) return forbidden
    const added: unknown[] = []
    if (!same(before?.['reviewers'], after['reviewers'])) {
      const previous = reviewers(before)
      const next = reviewers(after)
      if (!next) return forbidden
      for (const id of next) if (!previous?.has(id)) added.push(id)
    }
    if (!absent(after['assignee']) && after['assignee'] !== before?.['assignee']) added.push(after['assignee'])
    for (const id of added) if (!await reads(id, after)) return refuse(m, 'Choose someone who can read this item.')
    return { m: before ? m : { ...m, data: { ...after, creator: actor.name } } as Mutation }
  }

  async function activity(m: Mutation, before: Data | null, after: Data) {
    if ((!before || after['issue'] !== before['issue']) && !await open(after['issue'])) return missing
    if (!before && after['kind'] === 'event' && actor.mine(after['who']) && !serverFields.some(key => !absent(after[key]))) {
      if ('replies' in after || 'reactions' in after) return forbidden
      return { m: { ...m, data: { ...after, who: actor.name } } as Mutation }
    }
    if (!before && after['who'] === 'legan') {
      const field = after['kind'] === 'session' ? 'session' : 'text'
      if (Object.keys(without(after, ['issue', 'kind', 'who', 'time', 'at', field])).length) return forbidden
      if (field === 'session' && isRecordId(after['session'])) {
        const session = await read('agentSessions', after['session'])
        if (!session || session['issue'] === after['issue']) return { m }
      }
      return after['kind'] === 'event' && events.has(after['text']) ? { m } : forbidden
    }
    const data = comment(before, after, actor)
    return data ? { m: { ...m, data } as Mutation } : forbidden
  }

  const rule: Rule = async (m, stored) => {
    const { row, last } = stored
    if (!row && (m.op !== 'put' || m.baseRev)) return missing
    const before = row?.deleted ? await last() : row?.data ?? null
    const issue = m.collection === ISSUES_COLLECTION
    if (row && !before) return missing
    if (before && !(issue ? await reads(person, before) : await open(before['issue']))) {
      if (!isNewItem(m)) return missing
      const proposed = await rule(m, { ...stored, row: null })
      return 'm' in proposed ? { conflict: true } : proposed
    }
    if (!issue && before && !absent(before['document']) && !await canReadDocument(before['document'])) return missing
    if (row && m.baseRev !== undefined && m.baseRev !== row.rev) return { conflict: true }
    if (row?.deleted && m.op !== 'put') return missing
    if (!issue && before && (row?.deleted || m.op === 'delete')) {
      const who = before['who']
      const removable = before['kind'] === 'comment' && who !== 'legan' && (actor.mine(who) || (actor.moderator && (who || received(before))))
      if (row?.deleted) return removable && isDeepStrictEqual(before, m.data) ? { m } : missing
      return removable ? { m } : forbidden
    }
    if (m.op === 'delete') return { m }
    if (!isData(m.data)) return missing
    const after = m.op === 'patch' ? { ...before, ...m.data } : m.data
    if (!absent(after['document']) && after['document'] !== before?.['document'] && !await canReadDocument(after['document'])) return missing
    return issue ? item(m, before, after) : activity(m, before, after)
  }
  return rule
}

const workFields = ['title', 'description', 'files', 'document', 'project', 'body', 'slides', 'design', 'issue']

export function webAfterEdit(reader: Reader, { rewrite = async ({ next }) => next }: Policy): NonNullable<Policy['rewrite']> {
  return async change => {
    const { before } = change
    const next = await rewrite(change)
    const web = before?.['web']
    if (!before || !isData(web) || allowedWeb(reader, web)) return next
    return workFields.some(key => !same(before[key], next[key])) ? { ...next, web: null } : next
  }
}
