import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { HttpError, newId, type AccountId, type Tx } from '../../platform/index.ts'
import type { Block, Criterion, DecideAsk, DecideResult, FactoryKind, FactoryRecordKind, FactorySuggestion, SuggestedChange, SuggestedRecord, SuggestionState } from '../../../../shared/index.ts'
import { createBlueprintIn } from './blueprints.ts'
import { applyChange } from './changes.ts'
import { body, criteria, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { diffItems, type ItemChange } from './diff.ts'
import { contentMark } from './mark.ts'
import { createRequirementIn } from './requirements.ts'
import { ORIGIN } from './store.ts'
import { createWorkOrderIn } from './workOrders.ts'

export const COLLECTION = { requirement: 'requirements', blueprint: 'blueprints', workOrder: 'workOrders', testCase: 'testCases', testRun: 'testRuns', feedback: 'feedback', theme: 'feedbackThemes' } as const satisfies Record<FactoryRecordKind, string>
export const KINDS = Object.entries(COLLECTION) as [FactoryRecordKind, (typeof COLLECTION)[FactoryRecordKind]][]
export const NOUN: Readonly<Record<FactoryRecordKind, string>> = { requirement: 'requirement', blueprint: 'blueprint', workOrder: 'work order', testCase: 'test case', testRun: 'test run', feedback: 'feedback', theme: 'theme' }

const MAX_OPEN_CHANGES = 400
const MAX_NEW = 60
const SUGGESTIONS = 'factorySuggestions'

export type SpecText = { title: string; body: Block[]; criteria: Criterion[] }
export type Written = { title: string; body: Block[]; criteria: string[] | null }
export type Place = { accountId: AccountId; project: string; session: string; run: string }
export type OpenRecord = SpecText & { id: string; kind: FactoryRecordKind; key: string; archived: boolean; data: Record<string, unknown> }

export type Suggestions = {
  mine(tx: Tx, place: Place): Promise<FactorySuggestion[]>
  record(tx: Tx, place: Pick<Place, 'accountId' | 'project'>, id: string): Promise<OpenRecord | null>
  suggestText(tx: Tx, place: Place, record: OpenRecord & { kind: FactoryKind }, written: Written, why: string): Promise<FactorySuggestion | null>
  suggestRecord(tx: Tx, place: Place, kind: FactoryKind, record: SuggestedRecord, why: string, replaces: string | null): Promise<FactorySuggestion>
  takeBack(tx: Tx, place: Place, id: string): Promise<boolean>
}

const decideBody = z.object({
  requestId,
  decision: z.enum(['accept', 'reject']),
  items: z.array(z.object({ suggestion: recordId, changes: z.array(z.string().min(1).max(64)).max(MAX_OPEN_CHANGES * 2).optional() })).min(1).max(200),
})

const requirementSection = z.enum(['overview', 'features']).catch('features')
const blueprintSection = z.enum(['containers', 'components', 'features']).catch('features')

const isOpen = (item: { state: SuggestionState }) => item.state === 'open'
const isSuggestionId = (id: string) => id.startsWith('sug_')
const quoted = (text: string) => `“${text}”`

export const textOf = (data: Record<string, unknown>): SpecText => ({
  title: typeof data['title'] === 'string' ? data['title'] : '',
  body: body.safeParse(data['body'] ?? []).data ?? [],
  criteria: criteria.safeParse(data['criteria'] ?? []).data ?? [],
})

export const withOpen = (text: SpecText, suggestion: Pick<FactorySuggestion, 'changes'> | null): SpecText =>
  (suggestion?.changes ?? []).filter(isOpen).reduce((value, change) => applyChange(value, change, suggestion?.changes).value, text)

function settledState(changes: readonly SuggestedChange[]): SuggestionState {
  if (changes.some(isOpen)) return 'open'
  if (changes.some(change => change.state === 'accepted')) return 'accepted'
  return changes.some(change => change.state === 'rejected') ? 'rejected' : 'withdrawn'
}

const shapeOf = (change: SuggestedChange) => contentMark([change.part, change.before, change.after, 'follows' in change ? change.follows : null])

const shortId = (prefix: string) => `${prefix}${randomBytes(8).toString('base64url')}`

function criteriaOf(before: readonly Criterion[], texts: readonly string[]): Criterion[] {
  const left = [...before]
  return texts.map(text => {
    const at = left.findIndex(item => item.text === text)
    const [same] = at < 0 ? [] : left.splice(at, 1)
    return same ?? { id: '', text }
  })
}

type NewChange = { part: 'title'; before: string; after: string } | ({ part: 'body' } & ItemChange<Block>) | ({ part: 'criteria' } & ItemChange<Criterion>)

const opened = (change: NewChange): SuggestedChange => ({ id: shortId('chg_'), state: 'open', decidedAt: null, ...change })

export function changesBetween(now: SpecText, written: Written, pending: readonly SuggestedChange[]): SuggestedChange[] {
  const own = new Set(pending.flatMap(change => (change.part !== 'title' && !change.before && change.after ? [change.after.id] : [])))
  const fresh = (prefix: string) => (old: string) => (own.has(old) ? old : shortId(prefix))
  const working = withOpen(now, { changes: [...pending] })
  const changes = [
    ...(written.title.trim() !== now.title.trim() ? [opened({ part: 'title', before: now.title, after: written.title.trim() })] : []),
    ...diffItems(now.body, written.body, fresh('blk_')).map(change => opened({ part: 'body', ...change })),
    ...(written.criteria ? diffItems(now.criteria, criteriaOf(working.criteria, written.criteria), fresh('crt_')).map(change => opened({ part: 'criteria', ...change })) : pending.filter(change => change.part === 'criteria' && isOpen(change))),
  ]
  const kept = new Map(pending.filter(isOpen).map(change => [shapeOf(change), change.id]))
  return changes.map(change => ({ ...change, id: kept.get(shapeOf(change)) ?? change.id }))
}

export function createSuggestions({ platform, records, store }: Pick<Factory, 'platform' | 'records' | 'store'>): Suggestions {
  const now = () => platform.clock.now().toISOString()

  const save = async (tx: Tx, accountId: AccountId, suggestion: FactorySuggestion): Promise<FactorySuggestion> => {
    await store.put(tx, accountId, SUGGESTIONS, suggestion.id, suggestion)
    return suggestion
  }

  const mine: Suggestions['mine'] = async (tx, { accountId, project, session }) =>
    (await records.list(accountId, SUGGESTIONS, { tx }))
      .flatMap(record => (record.data && !record.deleted ? [{ ...record.data, id: record.id } as FactorySuggestion] : []))
      .filter(item => item.session === session && item.project === project)

  const fresh = (place: Place, kind: FactoryKind, why: string): FactorySuggestion => ({
    id: newId('sug', platform.clock.now().getTime()), project: place.project, session: place.session, run: place.run, kind, of: null, why, state: 'open',
    changes: [], record: null, made: null, at: now(), updatedAt: now(), decidedAt: null,
  })

  return {
    mine,

    async record(tx, { accountId, project }, id) {
      for (const [kind, collection] of KINDS) {
        const found = await store.read(accountId, collection, id, tx)
        if (!found) continue
        const data = found.data as unknown as Record<string, unknown>
        return data['project'] === project ? { ...textOf(data), id, kind, key: found.data.key, archived: !!data['archivedAt'], data } : null
      }
      return null
    },

    async suggestText(tx, place, record, written, why) {
      const open = (await mine(tx, place)).find(item => item.of === record.id && isOpen(item)) ?? null
      const changes = changesBetween(record, written, open?.changes ?? [])
      if (changes.length > MAX_OPEN_CHANGES) throw new HttpError(422, 'too_many_changes', `This changes more than ${MAX_OPEN_CHANGES} paragraphs. Suggest less at once.`)
      const decided = open?.changes.filter(change => !isOpen(change)) ?? []
      if (!open && !changes.length) return null
      const all = [...decided, ...changes]
      const state = settledState(all)
      return save(tx, place.accountId, { ...(open ?? fresh(place, record.kind, why)), run: place.run, of: record.id, why, state, changes: all, updatedAt: now(), decidedAt: state === 'open' ? null : now() })
    },

    async suggestRecord(tx, place, kind, record, why, replaces) {
      const all = await mine(tx, place)
      const open = replaces ? all.find(item => item.id === replaces && isOpen(item) && !item.of && item.kind === kind) : null
      if (replaces && !open) throw new HttpError(409, 'already_decided', 'That suggestion was already accepted, rejected or taken back.')
      if (!open && all.filter(item => !item.of && isOpen(item)).length >= MAX_NEW) throw new HttpError(422, 'too_many_suggestions', `There are already ${MAX_NEW} new records waiting for the person. Stop here and let them decide.`)
      return save(tx, place.accountId, { ...(open ?? fresh(place, kind, why)), run: place.run, why, record, updatedAt: now() })
    },

    async takeBack(tx, place, id) {
      const found = (await mine(tx, place)).find(item => item.id === id && isOpen(item))
      if (!found) return false
      const changes = found.changes.map(change => (isOpen(change) ? { ...change, state: 'withdrawn' as const, decidedAt: now() } : change))
      await save(tx, place.accountId, { ...found, changes, state: found.of ? settledState(changes) : 'withdrawn', updatedAt: now(), decidedAt: now() })
      return true
    },
  }
}

const STALE = 'This text changed after the suggestion was made, so nothing was replaced.'

const answer = (suggestion: string, outcome: DecideResult['outcome'], more: Partial<DecideResult> = {}): DecideResult => ({ suggestion, change: null, outcome, record: null, message: null, ...more })

export function createSuggestionLane(factory: Factory): Lane {
  const { requireAccount, platform, records, store } = factory
  const now = () => platform.clock.now().toISOString()

  const read = async (tx: Tx, accountId: AccountId, id: string): Promise<FactorySuggestion | null> => {
    const found = await records.get(accountId, SUGGESTIONS, id, { tx })
    return found?.data && !found.deleted ? ({ ...found.data, id } as FactorySuggestion) : null
  }

  const refOf = async (tx: Tx, accountId: AccountId, kind: FactoryKind, id: string | null): Promise<DecideResult['record']> => {
    const found = id ? await store.read(accountId, COLLECTION[kind], id, tx) : null
    return found && { kind, id: found.id, key: found.data.key }
  }

  const decideChanges = async (tx: Tx, accountId: AccountId, suggestion: FactorySuggestion, decision: 'accept' | 'reject', only: readonly string[] | undefined): Promise<DecideResult[]> => {
    const of = suggestion.of ?? ''
    const wanted = suggestion.changes.filter(change => (only ? only.includes(change.id) : isOpen(change)))
    const found = await store.read(accountId, COLLECTION[suggestion.kind], of, tx)
    const record = await refOf(tx, accountId, suggestion.kind, of)
    const blocked = (message: string) => wanted.map(change => answer(suggestion.id, 'blocked', { change: change.id, record, message }))
    if (decision === 'accept' && !found) return blocked(`This ${NOUN[suggestion.kind]} was deleted.`)
    if (decision === 'accept' && found?.data.archivedAt) return blocked(`${found.data.key} is archived. Restore it first.`)
    const results: DecideResult[] = []
    const decided = new Map<string, SuggestionState>()
    const before = textOf((found?.data ?? {}) as unknown as Record<string, unknown>)
    let value = before
    for (const change of wanted) {
      if (!isOpen(change)) {
        const settled = change.state === 'accepted' ? 'accepted' : 'rejected'
        results.push(answer(suggestion.id, settled, { change: change.id, record }))
        continue
      }
      if (decision === 'reject') {
        decided.set(change.id, 'rejected')
        results.push(answer(suggestion.id, 'rejected', { change: change.id, record }))
        continue
      }
      const { fit, value: next } = applyChange(value, change, suggestion.changes)
      if (fit === 'stale') {
        results.push(answer(suggestion.id, 'stale', { change: change.id, record, message: STALE }))
        continue
      }
      value = next
      decided.set(change.id, 'accepted')
      results.push(answer(suggestion.id, 'accepted', { change: change.id, record }))
    }
    if (value !== before && found) {
      const text = { title: title.parse(value.title), body: body.parse(value.body), ...(suggestion.kind !== 'blueprint' && { criteria: criteria.parse(value.criteria) }) }
      await store.patch(tx, accountId, COLLECTION[suggestion.kind], of, { ...text, updatedAt: now() })
    }
    if (decided.size) {
      const changes = suggestion.changes.map(change => ({ ...change, ...(decided.has(change.id) && { state: decided.get(change.id) ?? change.state, decidedAt: now() }) }))
      const state = settledState(changes)
      await store.put(tx, accountId, SUGGESTIONS, suggestion.id, { ...suggestion, changes, state, updatedAt: now(), decidedAt: state === 'open' ? null : now() })
    }
    return results
  }

  const real = async (tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<{ ids: string[]; waiting: FactorySuggestion | null }> => {
    const kept: string[] = []
    for (const id of ids) {
      if (!isSuggestionId(id)) {
        kept.push(id)
        continue
      }
      const other = await read(tx, accountId, id)
      if (other && isOpen(other)) return { ids: kept, waiting: other }
      if (other?.made) kept.push(other.made)
    }
    return { ids: kept, waiting: null }
  }

  const make = async (tx: Tx, accountId: AccountId, { project, kind }: FactorySuggestion, record: SuggestedRecord, links: { parent: string | null; requirements: string[]; blockedBy: string[] }): Promise<{ id: string }> => {
    const text = { project, title: record.title, body: record.body }
    if (kind === 'requirement') return createRequirementIn(factory, tx, accountId, { ...text, criteria: record.criteria, parent: links.parent, section: requirementSection.parse(record.section) })
    if (kind === 'blueprint') return createBlueprintIn(factory, tx, accountId, { ...text, requirements: links.requirements, parent: links.parent, section: blueprintSection.parse(record.section) })
    return createWorkOrderIn(factory, tx, accountId, { ...text, criteria: record.criteria, outOfScope: record.outOfScope ?? '', blueprint: record.blueprint ?? '', blockedBy: links.blockedBy })
  }

  const decideRecord = async (tx: Tx, accountId: AccountId, suggestion: FactorySuggestion, decision: 'accept' | 'reject'): Promise<DecideResult> => {
    const { id, record, kind } = suggestion
    if (!isOpen(suggestion)) return answer(id, suggestion.state === 'accepted' ? 'accepted' : 'rejected', { record: await refOf(tx, accountId, kind, suggestion.made) })
    const settle = (state: 'accepted' | 'rejected', made: string | null) => store.put(tx, accountId, SUGGESTIONS, id, { ...suggestion, state, made, updatedAt: now(), decidedAt: now() })
    if (decision === 'reject') {
      await settle('rejected', null)
      return answer(id, 'rejected')
    }
    if (!record) throw new Error(`The suggestion ${id} has no record.`)
    const parent = await real(tx, accountId, record.parent ? [record.parent] : [])
    const requirements = await real(tx, accountId, record.requirements ?? [])
    const blockedBy = await real(tx, accountId, record.blockedBy ?? [])
    const waiting = [parent, requirements, blockedBy].find(item => item.waiting)?.waiting
    if (waiting) return answer(id, 'blocked', { message: `Accept ${quoted(waiting.record?.title ?? '')} first.` })
    try {
      const made = await make(tx, accountId, suggestion, record, { parent: parent.ids[0] ?? null, requirements: requirements.ids, blockedBy: blockedBy.ids })
      await settle('accepted', made.id)
      return answer(id, 'accepted', { record: await refOf(tx, accountId, kind, made.id) })
    } catch (error) {
      if (error instanceof HttpError && error.status < 500) return answer(id, 'blocked', { message: error.message })
      throw error
    }
  }

  const decide = async (tx: Tx, accountId: AccountId, decision: 'accept' | 'reject', items: readonly DecideAsk[]): Promise<DecideResult[]> => {
    await records.mutate(accountId, ORIGIN, [], { tx })
    const results = new Map<string, DecideResult[]>()
    let left = [...items]
    while (left.length) {
      const blocked: DecideAsk[] = []
      for (const item of left) {
        const suggestion = await read(tx, accountId, item.suggestion)
        const made = !suggestion
          ? [answer(item.suggestion, 'blocked', { message: 'This suggestion is gone.' })]
          : suggestion.of ? await decideChanges(tx, accountId, suggestion, decision, item.changes) : [await decideRecord(tx, accountId, suggestion, decision)]
        results.set(item.suggestion, made)
        if (made.some(result => result.outcome === 'blocked')) blocked.push(item)
      }
      if (blocked.length === left.length) break
      left = blocked
    }
    return [...results.values()].flat()
  }

  return {
    routes(app) {
      app.post('/factory/suggestions/decide', async c => {
        const accountId = await requireAccount(c)
        const { requestId: request, decision, items } = decideBody.parse(await c.req.json())
        const asked = items.map((item): DecideAsk => ({ suggestion: item.suggestion, ...(item.changes && { changes: item.changes }) }))
        const results = await store.once(accountId, `suggestions:${request}`, tx => decide(tx, accountId, decision, asked))
        return c.json({ results })
      })
    },
  }
}

