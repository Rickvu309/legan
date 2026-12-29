import { isDeepStrictEqual } from 'node:util'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { Mutation } from './index.ts'
import { ISSUES_COLLECTION } from './work.ts'

type Claim = { identifier: string; team: string | null; live: boolean }

const TEAMS = `select data ->> 'key' as identifier, id as team, true as live from workspace_records
  where account_id = $1 and collection = 'teams' and not deleted and data ->> 'key' is not null`
const WITH_ISSUES = `${TEAMS}
  union
  select substring(id from '^(.+)-[0-9]+$'), data ->> 'team', false from workspace_records
  where account_id = $1 and collection = $2 and not deleted and id ~ '^.+-[0-9]+$'`

function lookupIn(tx: Tx, workspace: AccountId) {
  let issues: Map<string, string | null> | undefined
  return async () => {
    const { rows } = issues
      ? await tx.query<Claim>(TEAMS, [workspace])
      : await tx.query<Claim>(WITH_ISSUES, [workspace, ISSUES_COLLECTION])
    issues ??= new Map()
    const teams = new Map<string, string | null>()
    const keys = new Map<string, string>()
    for (const { identifier, team, live } of rows) {
      const key = identifier.toUpperCase()
      if (live && team) keys.set(team, key)
      const taken = live ? teams : issues
      taken.set(key, taken.has(key) && taken.get(key) !== team ? null : team)
    }
    return { teams, issues, keys }
  }
}

type Lookup = ReturnType<typeof lookupIn>

export function teamIdentifiersIn(lookup: Lookup, initial: Awaited<ReturnType<Lookup>> | null) {
  let claims = initial
  return async (team: string, identifier: unknown, stored: unknown) => {
    if (identifier === undefined || identifier === null || identifier === '') return null
    if (typeof identifier !== 'string') return isDeepStrictEqual(identifier, stored) ? null : 'forbidden' as const
    const key = identifier.toUpperCase()
    if (typeof stored === 'string' && stored.toUpperCase() === key) return null
    claims ??= await lookup()
    for (const taken of [claims.teams, claims.issues]) {
      if (taken.has(key) && taken.get(key) !== team) return 'identifier_taken' as const
    }
    claims.teams.set(key, team)
    return null
  }
}

const changesKey = (m: Mutation) => m.collection === 'teams' && (m.op !== 'patch' || Object.hasOwn(m.data ?? {}, 'key'))

function cutAt(group: Mutation[], start: number, keys: Map<string, string>) {
  const released = new Map<string, string>()
  for (let i = start; i < group.length; i++) {
    const m = group[i]!
    if (!changesKey(m)) continue
    const value = m.op === 'delete' ? undefined : m.data?.['key']
    const key = typeof value === 'string' ? value.toUpperCase() : ''
    if (key && released.has(key) && released.get(key) !== m.id) return i
    const old = keys.get(m.id)
    if (old && old !== key) released.set(old, m.id)
    keys.set(m.id, key)
  }
  return group.length
}

export async function* identifierRuns(tx: Tx, workspace: AccountId, runs: Mutation[][]) {
  for (const group of runs) {
    const lookup = lookupIn(tx, workspace)
    const last = group.findLastIndex(m => m.collection === 'teams' && m.op !== 'delete' && m.data?.['key'])
    let start = 0
    while (start < group.length) {
      const mayRelease = group.some((m, i) => i >= start && i < last && changesKey(m))
      const stored = mayRelease ? await lookup() : null
      const end = stored ? cutAt(group, start, stored.keys) : group.length
      yield { run: group.slice(start, end), claim: teamIdentifiersIn(lookup, stored) }
      start = end
    }
  }
}
