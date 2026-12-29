import { isDeepStrictEqual } from 'node:util'
import type { AccountId, Tx } from '../../platform/index.ts'
import { ISSUES_COLLECTION } from './work.ts'

type Claim = { identifier: string; team: string | null }

async function takenIn(tx: Tx, workspace: AccountId) {
  const { rows } = await tx.query<Claim>(
    `select data ->> 'key' as identifier, id as team from workspace_records
     where account_id = $1 and collection = 'teams' and not deleted and data ->> 'key' is not null
     union
     select substring(id from '^(.+)-[0-9]+$'), data ->> 'team' from workspace_records
     where account_id = $1 and collection = $2 and not deleted and id ~ '^.+-[0-9]+$'`,
    [workspace, ISSUES_COLLECTION],
  )
  const taken = new Map<string, string | null>()
  for (const { identifier, team } of rows) {
    const key = identifier.toUpperCase()
    taken.set(key, taken.has(key) && taken.get(key) !== team ? null : team)
  }
  return taken
}

export function teamIdentifiersIn(tx: Tx, workspace: AccountId) {
  let claims: ReturnType<typeof takenIn> | undefined
  return async (team: string, identifier: unknown, stored: unknown) => {
    if (identifier === undefined || identifier === '') return null
    if (typeof identifier !== 'string') return isDeepStrictEqual(identifier, stored) ? null : 'forbidden' as const
    const key = identifier.toUpperCase()
    if (typeof stored === 'string' && stored.toUpperCase() === key) return null
    const taken = await (claims ??= takenIn(tx, workspace))
    if (taken.has(key) && taken.get(key) !== team) return 'identifier_taken' as const
    taken.set(key, team)
    return null
  }
}
