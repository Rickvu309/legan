import { fromMarkdown } from 'mdast-util-from-markdown'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { DataOf, FactoryRecordKind, FactorySuggestion, KnownCases, TestStep } from '../../../../shared/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { firstPart } from './firstPart.ts'

const LEAST_COPIED = 40
const MOST_QUOTED = 200
const LINES = /\r\n?|[\n\u2028\u2029]/
const LINE_MARK = /^\s*(?:(?:[-+*•–>]|#{1,6}|\d{1,9}[.)])\s+|\[[ x]\]\s+)+/i
const UNSEEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu
const MARKS = /[*_`~\\]/g
const QUOTES = /(?:['"\u02b9-\u02bc\u02ee\u2032-\u2037\u301d-\u301f]|[\p{Pi}\p{Pf}\u201a\u201e])+/gu
const DASHES = /[\p{Pd}\u2212]+/gu
const ENTITY = /&(?:#x[\da-f]{1,6}|#\d{1,7}|[a-z][\da-z]{1,31});/gi

export type Text = { [K in 'title' | 'body' | 'criteria' | 'outOfScope']?: unknown }
export type CaseText = { name: string; preconditions?: string | undefined; steps?: readonly TestStep[] | undefined }

const itemsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const fieldOf = (value: unknown, field: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[field] : undefined)

function decoded(value: string): string {
  const entities = value.includes('&') ? [...new Set(value.match(ENTITY))] : []
  if (!entities.length) return value
  const signs = new Map<string, string>()
  for (const node of fromMarkdown(entities.map(one => `# ${one}x`).join('\n')).children) {
    const text = 'children' in node && node.children[0]
    const entity = entities[signs.size]!
    signs.set(entity, text && text.type === 'text' ? text.value.slice(0, -1) : entity)
  }
  return value.replace(ENTITY, entity => signs.get(entity) ?? entity)
}

const plain = (value: unknown): string => (typeof value === 'string'
  ? decoded(value).replace(UNSEEN, '').split(LINES).map(line => line.replace(LINE_MARK, '')).join(' ')
    .replaceAll('´', "'").normalize('NFKC').replace(MARKS, '').replace(QUOTES, "'").replace(DASHES, '-').replace(/\s\s+|[^\S ]/g, ' ').trim().toLowerCase()
  : '')

const blockWords = (block: unknown): string => [fieldOf(block, 'text'), ...itemsOf(fieldOf(block, 'rows')).flatMap(itemsOf)].filter(one => typeof one === 'string').join('\n')

const partsOf = ({ title, body, criteria, outOfScope }: Text): [place: string, text: unknown][] => [
  ['the title', title], ['the text', itemsOf(body).map(blockWords).join('\n')],
  ...itemsOf(criteria).map((one, n): [string, unknown] => [`criterion ${n + 1}`, fieldOf(one, 'text')]), ['what is out of scope', outOfScope],
]

export const wordsOf = (text: Text): string => partsOf(text).flatMap(([, one]) => (typeof one === 'string' ? [one] : [])).join('\n')

function foundIn(texts: readonly string[], phrases: ReadonlySet<string>): ReadonlyMap<string, number> {
  const byStart = new Map<string, string[]>()
  for (const phrase of phrases) {
    const start = phrase.slice(0, LEAST_COPIED)
    const same = byStart.get(start)
    if (same) same.push(phrase)
    else byStart.set(start, [phrase])
  }
  const found = new Map<string, number>()
  if (!phrases.size) return found
  for (const text of texts) {
    for (let at = 0; at <= text.length - LEAST_COPIED; at++) {
      for (const phrase of byStart.get(text.slice(at, at + LEAST_COPIED)) ?? []) if (!found.has(phrase) && text.startsWith(phrase, at)) found.set(phrase, at)
    }
  }
  return found
}

const toldBy = (cases: readonly CaseText[]) => cases.flatMap(({ name, preconditions, steps }) =>
  [preconditions, ...itemsOf(steps).flatMap(one => [fieldOf(one, 'action'), fieldOf(one, 'expected')])]
    .flatMap(words => (typeof words === 'string' ? [...new Set([...words.split(LINES), words])] : []))
    .map(words => ({ name, words: words.trim(), wanted: plain(words) }))
    .filter(({ wanted }) => wanted.length >= LEAST_COPIED))

export function copiedFrom(texts: readonly string[], cases: readonly CaseText[], known: readonly string[]): { name: string; words: string } | null {
  const told = toldBy(cases)
  const written = foundIn(texts.map(plain), new Set(told.map(({ wanted }) => wanted)))
  const allowed = foundIn(known.map(plain), new Set(written.keys()))
  const copied = told.find(({ wanted }) => written.has(wanted) && !allowed.has(wanted))
  return copied ? { name: copied.name, words: firstPart(copied.words, MOST_QUOTED) } : null
}

type Project = { records: Pick<WorkspaceHandle, 'list'>; tx: Tx; accountId: AccountId; project: string }

const inProject = async <C extends 'testCases' | 'requirements' | 'blueprints'>({ records, tx, accountId, project }: Project, collection: C, fields: readonly string[]): Promise<{ id: string; data: Partial<DataOf<C>> }[]> =>
  (await records.list(accountId, collection, { tx, fields: ['project', ...fields] })).flatMap(({ id, data, deleted }) => (data && !deleted && data.project === project ? [{ id, data }] : []))

const casesIn = async (place: Project): Promise<CaseText[]> =>
  (await inProject(place, 'testCases', ['key', 'preconditions', 'steps'])).map(({ data: { key = '', preconditions, steps } }) => ({ name: key, preconditions, steps }))

async function peoplesWordsIn(place: Project): Promise<string[]> {
  const requirements = await inProject(place, 'requirements', ['title', 'body', 'criteria', 'agentWords'])
  const blueprints = await inProject(place, 'blueprints', ['title', 'body', 'agentWords', 'approved'])
  const approvedAt = new Map<string, string>()
  for (const { id, data: { approved } } of blueprints) {
    if (!approved || approved.agent) continue
    for (const one of [id, ...approved.requirements.map(pin => pin.id)]) if (approved.at > (approvedAt.get(one) ?? '')) approvedAt.set(one, approved.at)
  }
  return [...requirements, ...blueprints].flatMap(({ id, data }) => (!data.agentWords || data.agentWords < (approvedAt.get(id) ?? '') ? [wordsOf(data)] : []))
}

export async function copiedIn(place: Project, texts: readonly string[], ownCases: readonly CaseText[]): Promise<ReturnType<typeof copiedFrom>> {
  return copiedFrom(texts, [...await casesIn(place), ...ownCases], await peoplesWordsIn(place))
}

const listed = new Intl.ListFormat('en', { type: 'conjunction' })

const joined = (parts: ReturnType<typeof partsOf>): { text: string; placesAt(at: number, length: number): string[] } => {
  const spans: { place: string; from: number; to: number }[] = []
  let text = ''
  for (const [place, one] of parts) {
    const words = plain(one)
    if (!words) continue
    const from = text ? text.length + 1 : 0
    text = text ? `${text} ${words}` : words
    spans.push({ place, from, to: text.length })
  }
  return { text, placesAt: (at, length) => spans.flatMap(({ place, from, to }) => (from < at + length && at < to ? [place] : [])) }
}

export async function repeatIn(place: Project, sent: Text, before: { text: Text; isKnown: boolean } | null): Promise<string | null> {
  const phrases = new Set(toldBy(await casesIn(place)).map(({ wanted }) => wanted))
  const change = Object.fromEntries(Object.entries(sent).filter(([, value]) => value !== undefined)) as Text
  const [own, whole] = [joined(partsOf(change)), joined(partsOf({ ...before?.text, ...change }))]
  const [inOwn, inWhole] = [foundIn([own.text], phrases), foundIn([whole.text], phrases)]
  const stored = before ? foundIn([joined(partsOf(before.text)).text], phrases) : new Map<string, number>()
  const places = new Map<string, string[]>()
  for (const [phrase, at] of inWhole) if (!stored.has(phrase)) places.set(phrase, whole.placesAt(at, phrase.length))
  for (const [phrase, at] of inOwn) if (!stored.has(phrase) || !before?.isKnown) places.set(phrase, own.placesAt(at, phrase.length))
  if (!places.size) return null
  const allowed = foundIn((await peoplesWordsIn(place)).map(plain), new Set(places.keys()))
  for (const [phrase, names] of places) {
    if (allowed.has(phrase)) continue
    const said = listed.format(names)
    return `${said.charAt(0).toUpperCase()}${said.slice(1)} ${names.length > 1 ? 'together repeat' : 'repeats'}`
  }
  return null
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
