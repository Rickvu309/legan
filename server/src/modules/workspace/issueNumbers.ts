import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import { lockAccount } from './mutate.ts'
import { readOne } from './read.ts'
import { ISSUES_COLLECTION } from './work.ts'

export async function nextIssueId(tx: Tx, accountId: AccountId, team: string | null, besides: readonly string[] = []): Promise<string> {
  await lockAccount(tx, accountId)
  const named = team === null ? null : (await readOne(tx, accountId, 'teams', team))?.data?.['key']
  const key = typeof named === 'string' && named ? named : 'ISS'
  const { rows } = await tx.query<{ id: string }>('select id from workspace_records where account_id = $1 and collection = $2 and not deleted and starts_with(id, $3)', [accountId, ISSUES_COLLECTION, `${key}-`])
  const used = new Set([...rows.map(({ id }) => id), ...besides])
  let last = 0
  for (const id of used) {
    const number = id.startsWith(`${key}-`) ? id.slice(key.length + 1) : ''
    if (/^\d+$/.test(number) && Number.isSafeInteger(Number(number) + 1)) last = Math.max(last, Number(number))
  }
  const next = `${key}-${last + 1}`
  if (used.has(next)) throw new HttpError(409, 'no_free_number', `No free issue number is left for ${key}.`)
  return next
}
