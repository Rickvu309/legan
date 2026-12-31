import type { AccountId, Tx } from '../../platform/index.ts'
import type { DataOf, FactoryRecordKind, FactorySuggestion, KnownCases, TestStep } from '../../../../shared/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { firstPart } from './firstPart.ts'

const LEAST_COPIED = 40
const MOST_QUOTED = 200
const MARKS = /[*_`~\\]/g
const LIST_MARK = /^\s*(?:[-*+]|\d+[.)])\s+/

export type Text = { [K in 'title' | 'body' | 'criteria' | 'outOfScope']?: unknown }
export type CaseText = { name: string; preconditions?: string | undefined; steps?: readonly TestStep[] | undefined }

const itemsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const fieldOf = (value: unknown, field: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[field] : undefined)
const plain = (value: unknown): string => (typeof value === 'string' ? value.replace(MARKS, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase() : '')

const blockWords = (block: unknown): string => [fieldOf(block, 'text'), ...itemsOf(fieldOf(block, 'rows')).flatMap(itemsOf)].filter(one => typeof one === 'string').join('\n')

export const wordsOf = ({ title, body, criteria, outOfScope }: Text): string =>
  [title, itemsOf(body).map(blockWords).join('\n'), ...itemsOf(criteria).map(one => fieldOf(one, 'text')), outOfScope].map(plain).join('\n')

function foundIn(texts: readonly string[], phrases: ReadonlySet<string>): ReadonlySet<string> {
  const byStart = new Map<string, string[]>()
  for (const phrase of phrases) {
    const start = phrase.slice(0, LEAST_COPIED)
    const same = byStart.get(start)
    if (same) same.push(phrase)
    else byStart.set(start, [phrase])
  }
  const found = new Set<string>()
  if (!phrases.size) return found
  for (const text of texts) {
    for (let at = 0; at <= text.length - LEAST_COPIED; at++) {
      for (const phrase of byStart.get(text.slice(at, at + LEAST_COPIED)) ?? []) if (text.startsWith(phrase, at)) found.add(phrase)
    }
  }
  return found
}

export function copiedFrom(texts: readonly string[], cases: readonly CaseText[], known: readonly string[]): { name: string; words: string } | null {
  const told = cases.flatMap(({ name, preconditions, steps }) =>
    [...String(preconditions ?? '').split(/\r?\n/), ...itemsOf(steps).flatMap(one => [fieldOf(one, 'action'), fieldOf(one, 'expected')])]
      .map(words => ({ name, words: String(words).trim(), wanted: plain(typeof words === 'string' ? words.replace(LIST_MARK, '') : '') }))
      .filter(({ wanted }) => wanted.length >= LEAST_COPIED))
  const written = foundIn(texts.map(plain), new Set(told.map(({ wanted }) => wanted)))
  const allowed = foundIn(known.map(plain), written)
  const copied = told.find(({ wanted }) => written.has(wanted) && !allowed.has(wanted))
  return copied ? { name: copied.name, words: firstPart(copied.words, MOST_QUOTED) } : null
}

type Rest = { cases?: readonly CaseText[]; known?: readonly string[] }

export async function copiedIn(records: Pick<WorkspaceHandle, 'list'>, tx: Tx, accountId: AccountId, project: string, texts: readonly string[], { cases = [], known = [] }: Rest = {}): Promise<ReturnType<typeof copiedFrom>> {
  const inProject = async <C extends 'testCases' | 'requirements' | 'blueprints'>(collection: C, fields: readonly string[]): Promise<Partial<DataOf<C>>[]> =>
    (await records.list(accountId, collection, { tx, fields: ['project', ...fields] })).flatMap(({ data, deleted }) => (data && !deleted && data.project === project ? [data] : []))
  const own = (await inProject('testCases', ['key', 'preconditions', 'steps'])).map(({ key = '', preconditions, steps }) => ({ name: key, preconditions, steps }))
  const specs = [...await inProject('requirements', ['title', 'body', 'criteria']), ...await inProject('blueprints', ['title', 'body'])]
  return copiedFrom(texts, [...own, ...cases], [...specs.map(wordsOf), ...known])
}

export const shownCases = (kind: FactoryRecordKind, id: string, data: Record<string, unknown>): string[] => {
  if (kind === 'testCase') return [id]
  const { cases, how } = (data['tests'] ?? {}) as Partial<KnownCases>
  return kind === 'workOrder' && how === 'included' ? itemsOf(cases).map(String) : []
}

export async function keepRead(tx: Tx, accountId: AccountId, session: string, cases: readonly string[]): Promise<void> {
  if (cases.length) await tx.query('insert into factory_cases_read (account_id, session_id, test_case) select $1, $2, unnest($3::text[]) on conflict do nothing', [accountId, session, cases])
}

export async function casesKnownTo(tx: Tx, accountId: AccountId, session: string, mine: readonly FactorySuggestion[]): Promise<KnownCases | null> {
  const { rows } = await tx.query<{ test_case: string }>('select test_case from factory_cases_read where account_id = $1 and session_id = $2 order by test_case', [accountId, session])
  const cases = [...new Set([...rows.map(row => row.test_case), ...mine.filter(item => item.kind === 'testCase').map(item => item.made ?? item.id)])]
  return cases.length ? { cases, how: 'read' } : null
}

export const tellsSteps = (order: object): boolean => shownCases('workOrder', '', order as Record<string, unknown>).length > 0

export async function chatsWithSteps(records: Pick<WorkspaceHandle, 'list'>, tx: Tx, accountId: AccountId, sessions: readonly string[]): Promise<ReadonlySet<string>> {
  if (!sessions.length) return new Set()
  const { rows } = await tx.query<{ session_id: string }>('select distinct session_id from factory_cases_read where account_id = $1 and session_id = any($2)', [accountId, sessions])
  const told = new Set<unknown>(rows.map(row => row.session_id))
  for (const { data } of await records.list(accountId, 'factorySuggestions', { tx, fields: ['kind', 'session'] })) if (data?.kind === 'testCase') told.add(data.session)
  const orders = new Set((await records.list(accountId, 'workOrders', { tx, fields: ['tests'] })).flatMap(({ id, data }) => (data && tellsSteps(data) ? [id] : [])))
  if (orders.size) for (const { data } of await records.list(accountId, 'workAttempts', { tx, fields: ['order', 'session'] })) if (data && orders.has(data.order)) told.add(data.session)
  return new Set(sessions.filter(id => told.has(id)))
}
