import type { AccountId, Queryable } from '../../platform/index.ts'
import type { Mutation } from './index.ts'
import { personIn } from './reading.ts'

export const PEOPLE_COLLECTION = 'people'

const WITH_MEMBERS = ['teams', 'projects']

type Data = Readonly<Record<string, unknown>>

type Known = {
  workspace: AccountId
  isLive: boolean
  stored: () => Promise<Data | null>
  past: () => Promise<readonly Data[]>
  left: (people: readonly string[]) => Promise<readonly string[]>
}

const membersIn = (data: Data | null | undefined): readonly unknown[] => (Array.isArray(data?.['members']) ? data['members'] : [])

const exceptIn = (workspace: AccountId) => (list: readonly unknown[], others: readonly unknown[]): unknown[] => {
  const known = new Set(others.map(one => personIn(workspace, one)))
  return list.filter(one => !known.has(personIn(workspace, one)))
}

const named = (list: readonly unknown[]) => list.filter(one => typeof one === 'string')

export const asksForMembers = ({ collection, op, data }: Mutation): boolean => op !== 'delete' && WITH_MEMBERS.includes(collection) && (Array.isArray(data?.['members']) || typeof data?.['lead'] === 'string')

async function memberChanges(m: Mutation, now: readonly unknown[], { workspace, isLive, past }: Known) {
  const except = exceptIn(workspace)
  const sent = membersIn(m.data)
  const saysChange = !!m.from && 'members' in m.from
  const before = membersIn(m.from)
  const wanted = saysChange && except(before, now).length + except(now, before).length > 0 ? [...except(now, except(before, sent)), ...except(except(sent, before), now)] : sent
  const added = named(except(wanted, now))
  const entering = isLive ? added : named(wanted)
  const returning = saysChange || !added.length ? [] : except(added, except(added, (await past()).flatMap(membersIn)))
  return { wanted, entering, returning }
}

export async function withMembers(m: Mutation, known: Known): Promise<{ m: Mutation; staysOut: boolean }> {
  const hasList = Array.isArray(m.data?.['members'])
  const stored = known.isLive || hasList ? await known.stored() : null
  const current = known.isLive ? stored?.['lead'] ?? null : null
  const lead = m.data?.['lead']
  const requested = typeof lead === 'string' && personIn(known.workspace, lead) !== personIn(known.workspace, current) ? lead : undefined
  const list = hasList ? await memberChanges(m, membersIn(stored), known) : null
  const entering = list?.entering ?? []
  const people = requested === undefined ? entering : [...entering, requested]
  const left = new Set(people.length ? await known.left(people) : [])
  const corrected = requested !== undefined && left.has(requested) ? { ...m, data: { ...m.data, lead: current } } : m
  if (!list) return { m: corrected, staysOut: false }
  const out = [...list.returning, ...entering.filter(person => left.has(person))]
  const { members: _, ...from } = m.from ?? {}
  return { m: { ...corrected, data: { ...corrected.data, members: exceptIn(known.workspace)(list.wanted, out) }, ...(m.from && { from }) } as Mutation, staysOut: out.length > 0 }
}

export async function readLeft(q: Queryable, accountId: AccountId, people: readonly string[]): Promise<ReadonlySet<string>> {
  const { rows } = await q.query<{ id: string }>('select id from workspace_records where account_id = $1 and collection = $2 and id = any($3::text[]) and deleted', [accountId, PEOPLE_COLLECTION, people])
  return new Set(rows.map(row => row.id))
}

export async function readWithout(q: Queryable, accountId: AccountId, people: readonly string[]): Promise<{ collection: string; id: string; data: { members?: unknown[]; lead?: null } }[]> {
  const { rows } = await q.query<{ collection: string; id: string; members: unknown[] | null; led: boolean | null }>(
    `select collection, id, members, led from (
       select collection, id,
         case when jsonb_typeof(data -> 'members') = 'array' and data -> 'members' ?| $3::text[] then data -> 'members' end as members,
         jsonb_typeof(data -> 'lead') = 'string' and data ->> 'lead' = any($3::text[]) as led
       from workspace_records where account_id = $1 and collection = any($2::text[]) and not deleted
     ) as live where members is not null or led order by collection, id`,
    [accountId, WITH_MEMBERS, people],
  )
  return rows.map(({ collection, id, members, led }) => ({ collection, id, data: { ...(members && { members: exceptIn(accountId)(members, people) }), ...(led && { lead: null }) } }))
}
