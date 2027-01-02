import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import type { Mutation } from './index.ts'
import { lockAccount } from './mutate.ts'
import { readOne } from './read.ts'
import { ISSUES_COLLECTION } from './work.ts'

type Numbers = { last: number; used: Set<string> }
type Counting = { keys: Map<string | null, string>; numbers: Map<string, Numbers> }

const counting = new WeakMap<Tx, Map<AccountId, Counting>>()

function count(key: string, numbers: Numbers, id: string): void {
  if (!id.startsWith(`${key}-`)) return
  const number = id.slice(key.length + 1)
  numbers.used.add(id)
  if (/^\d+$/.test(number) && Number.isSafeInteger(Number(number) + 1)) numbers.last = Math.max(numbers.last, Number(number))
}

export function noteNumbers(tx: Tx, accountId: AccountId, mutations: readonly Pick<Mutation, 'collection' | 'id'>[]): void {
  for (const [key, numbers] of counting.get(tx)?.get(accountId)?.numbers ?? []) {
    for (const { collection, id } of mutations) if (collection === ISSUES_COLLECTION) count(key, numbers, id)
  }
}

async function countingIn(tx: Tx, accountId: AccountId): Promise<Counting> {
  const accounts = counting.get(tx) ?? new Map<AccountId, Counting>()
  counting.set(tx, accounts)
  const known = accounts.get(accountId)
  if (known) return known
  await lockAccount(tx, accountId)
  const made: Counting = { keys: new Map(), numbers: new Map() }
  accounts.set(accountId, made)
  return made
}

async function keyOf(tx: Tx, accountId: AccountId, team: string | null): Promise<string> {
  const named = team === null ? null : (await readOne(tx, accountId, 'teams', team))?.data?.['key']
  return typeof named === 'string' && named ? named : 'ISS'
}

async function numbersOf(tx: Tx, accountId: AccountId, key: string): Promise<Numbers> {
  const { rows } = await tx.query<{ id: string }>('select id from workspace_records where account_id = $1 and collection = $2 and not deleted and starts_with(id, $3)', [accountId, ISSUES_COLLECTION, `${key}-`])
  const numbers: Numbers = { last: 0, used: new Set() }
  for (const { id } of rows) count(key, numbers, id)
  return numbers
}

export async function nextIssueId(tx: Tx, accountId: AccountId, team: string | null): Promise<string> {
  const { keys, numbers: known } = await countingIn(tx, accountId)
  const key = keys.get(team) ?? await keyOf(tx, accountId, team)
  keys.set(team, key)
  const numbers = known.get(key) ?? await numbersOf(tx, accountId, key)
  known.set(key, numbers)
  const next = `${key}-${numbers.last + 1}`
  if (numbers.used.has(next)) throw new HttpError(409, 'no_free_number', `No free issue number is left for ${key}.`)
  count(key, numbers, next)
  return next
}
