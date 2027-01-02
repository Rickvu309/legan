import { projectsOf } from './access.ts'
import { randomBytes } from 'node:crypto'
import { setImmediate as pause } from 'node:timers/promises'
import { z } from 'zod'
import { HttpError, newId, takesUpTo, type AccountId, type Tx } from '../../platform/index.ts'
import type { AgentStep, Block, Criterion, DecideAsk, DecideResult, FactoryKind, FactoryRecordKind, FactorySuggestion, FilesRead, KnownCases, SpecKind, SpecVersion, SuggestedChange, SuggestedRecord, SuggestionState, TextAuthor } from '../../../../shared/index.ts'
import type { About, Actor } from './actor.ts'
import { stepOf, versionTextOf } from './agentSteps.ts'
import { createBlueprintIn } from './blueprints.ts'
import { outdated, type Checked } from './caseLinks.ts'
import { applyChange } from './changes.ts'
import { body, criteria, recordId, requestId, title } from './content.ts'
import type { Factory, Lane, WithActions } from './context.ts'
import { diffItems, fewestChanges, isReplaced, type ItemChange } from './diff.ts'
import { lastingId, type CriterionSource } from './lasting.ts'
import { contentMark } from './mark.ts'
import { namedFiles, type NamedFile } from './namedFiles.ts'
import { createRequirementIn } from './requirements.ts'
import { ORIGIN, notFound, type Draft } from './store.ts'
import { createTestCaseIn } from './tests.ts'
import { writeVersions } from './versions.ts'
import { createWorkOrderIn } from './workOrders.ts'

export const COLLECTION = { requirement: 'requirements', blueprint: 'blueprints', workOrder: 'workOrders', testCase: 'testCases', testRun: 'testRuns', feedback: 'feedback', theme: 'feedbackThemes' } as const satisfies Record<FactoryRecordKind, string>
export const KINDS = Object.entries(COLLECTION) as [FactoryRecordKind, (typeof COLLECTION)[FactoryRecordKind]][]
export const NOUN: Readonly<Record<FactoryRecordKind, string>> = { requirement: 'requirement', blueprint: 'blueprint', workOrder: 'work order', testCase: 'test case', testRun: 'test run', feedback: 'feedback', theme: 'theme' }

const MAX_DECIDE_REQUEST = 1_000_000
const MAX_OPEN_CHANGES = 400
const MAX_NEW = 60
const MAX_LOOKED_UP = 1000
const SUGGESTIONS = 'factorySuggestions'

export type SpecText = { title: string; body: Block[]; criteria: Criterion[] }
export type Written = { title: string; body: Block[]; criteria: string[] | null }
type Ground = { accountId: AccountId; project: string }
export type ThreadPlace = Ground & { session: string; run: string; from?: never }
export type Place = ThreadPlace | (Ground & { from: AgentStep; session?: never; run?: never })
export type OpenRecord = SpecText & { id: string; kind: FactoryRecordKind; key: string; archived: boolean; data: Record<string, unknown> }

type NameToFind = Pick<NamedFile, 'path' | 'isNew'>

export type Suggestions = {
  mine(tx: Tx, place: Place): Promise<FactorySuggestion[]>
  record(tx: Tx, place: Ground, id: string): Promise<OpenRecord | null>
  suggestText(tx: Tx, place: Place, record: OpenRecord & { kind: FactoryKind }, written: Written, why: string): Promise<FactorySuggestion | null>
  suggestRecord(tx: Tx, place: Place, kind: FactoryKind, record: SuggestedRecord, why: string, replaces: string | null, tests?: KnownCases | null): Promise<FactorySuggestion>
  takeBack(tx: Tx, place: Place, id: string): Promise<boolean>
  namedBy(tx: Tx, accountId: AccountId, run: string): Promise<NameToFind[]>
  heardFiles(tx: Tx, accountId: AccountId, run: string, read: FilesRead): Promise<void>
}

const pageInput = z.object({
  requestId,
  decision: z.enum(['accept', 'reject']),
  items: z.array(z.object({ suggestion: recordId, changes: z.array(z.string().min(1).max(64)).max(MAX_OPEN_CHANGES * 2).optional(), seen: z.string().min(1).max(64).optional() })).min(1).max(200),
})
export const decideInput = pageInput.omit({ decision: true })

const requirementSection = z.enum(['overview', 'features']).catch('features')
const blueprintSection = z.enum(['containers', 'components', 'features']).catch('features')

export const undoInput = z.object({ requestId, decision: requestId })

const UNREAD = { read: undefined }

const isOpen = (item: { state: SuggestionState }) => item.state === 'open'
const acceptedIn = ({ made, of, changes }: FactorySuggestion): string | null => made ?? (changes.some(change => change.state === 'accepted') ? of : null)
export const isSuggestionId = (id: string) => id.startsWith('sug_')
const quoted = (text: string) => `“${text}”`

export const textOf = (data: Record<string, unknown>): SpecText => ({
  title: typeof data['title'] === 'string' ? data['title'] : '',
  body: body.safeParse(data['body'] ?? []).data ?? [],
  criteria: criteria.safeParse(data['criteria'] ?? []).data ?? [],
})

export const withOpen = (text: SpecText, suggestion: Pick<FactorySuggestion, 'changes'> | null): SpecText =>
  (suggestion?.changes ?? []).filter(isOpen).reduce((value, change) => applyChange(value, change, suggestion?.changes).value, text)

export const openRecord = (kind: FactoryRecordKind, id: string, key: string, data: Record<string, unknown>): OpenRecord => ({ ...textOf(data), id, kind, key, archived: !!data['archivedAt'], data })

export function ownRecord(mine: readonly FactorySuggestion[], project: string, id: string, kind: FactoryKind): string | null {
  const own = mine.find(item => item.id === id && item.kind === kind && item.project === project && !item.of)
  return own?.state === 'open' || own?.state === 'accepted' ? own.made ?? own.id : null
}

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

const withLastingIds = (listed: readonly Criterion[], sources: readonly CriterionSource[]): Criterion[] => {
  const taken = new Set<string>()
  return listed.map(({ text }) => {
    const source = sources.find(one => !taken.has(lastingId(one)) && one.criterion.text.trim() === text.trim())
    const id = source ? lastingId(source) : shortId('crt_')
    taken.add(id)
    return { id, text }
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

function refuseOver(changes: number): void {
  if (changes > MAX_OPEN_CHANGES) throw new HttpError(422, 'too_many_changes', `This changes more than ${MAX_OPEN_CHANGES} paragraphs. Suggest less at once.`)
}

export function createSuggestions({ platform, records, store }: Pick<Factory, 'platform' | 'records' | 'store'>): Suggestions {
  const now = () => platform.clock.now().toISOString()

  const save = async (tx: Tx, accountId: AccountId, suggestion: FactorySuggestion): Promise<FactorySuggestion> => {
    await store.put(tx, accountId, SUGGESTIONS, suggestion.id, suggestion, 'suggestion')
    return suggestion
  }

  const create = async (tx: Tx, { accountId, from }: Place, suggestion: FactorySuggestion): Promise<FactorySuggestion> => {
    if (from) await tx.query('insert into factory_suggestion_owners (account_id, suggestion, connection_id) values ($1, $2, $3)', [accountId, suggestion.id, from.agent.id])
    return save(tx, accountId, suggestion)
  }

  const listed = async (tx: Tx, accountId: AccountId, ids?: readonly string[]): Promise<FactorySuggestion[]> =>
    (await records.list(accountId, SUGGESTIONS, { tx, ...(ids && { ids }) })).flatMap(({ id, data, deleted }) => (data && !deleted ? [{ ...data, id } as FactorySuggestion] : []))

  const mine: Suggestions['mine'] = async (tx, { accountId, project, session, from }) => {
    if (!from) return (await listed(tx, accountId)).filter(item => item.session === session && item.project === project)
    const { rows } = await tx.query<{ suggestion: string }>('select suggestion from factory_suggestion_owners where account_id = $1 and connection_id = $2', [accountId, from.agent.id])
    return rows.length ? listed(tx, accountId, rows.map(row => row.suggestion)) : []
  }

  const fresh = (place: Place, kind: FactoryKind, why: string): FactorySuggestion => ({
    id: newId('sug', platform.clock.now().getTime()), project: place.project, session: place.session ?? null, run: place.run ?? null, ...(place.from && { from: place.from }), kind, of: null, why, state: 'open',
    changes: [], record: null, made: null, at: now(), updatedAt: now(), decidedAt: null,
  })

  async function* ofRun(tx: Tx, accountId: AccountId, run: string, all: readonly FactorySuggestion[]): AsyncGenerator<{ suggestion: FactorySuggestion; names: NamedFile[] }> {
    for (const suggestion of all) {
      if (suggestion.run !== run || suggestion.kind !== 'blueprint' || suggestion.state === 'withdrawn' || suggestion.state === 'rejected') continue
      const record = suggestion.of ? await store.read(accountId, 'blueprints', suggestion.of, tx) : null
      const text = suggestion.record?.body ?? (record && withOpen(textOf(record.data as unknown as Record<string, unknown>), suggestion).body) ?? []
      const names = namedFiles(text)
      if (names.length) yield { suggestion, names }
      await pause()
    }
  }

  const keepOnRecord = async (tx: Tx, accountId: AccountId, id: string, read: FilesRead, made: boolean): Promise<void> => {
    if (!(await store.read(accountId, 'blueprints', id, tx))) return
    await store.patch(tx, accountId, 'blueprints', id, { read })
    if (!made) return
    const { rev } = await store.require(accountId, 'blueprints', id, tx)
    const { rows } = await tx.query<{ id: string; undo: Done }>('select id, undo from factory_decisions where account_id = $1 and undone_at is null and undo @> $2', [accountId, JSON.stringify({ made: [{ id }] })])
    for (const { id: decision, undo } of rows) {
      const next = { ...undo, made: undo.made.map(item => (item.id === id && item.rev === rev - 1 ? { ...item, rev } : item)) }
      await tx.query('update factory_decisions set undo = $3 where account_id = $1 and id = $2', [accountId, decision, JSON.stringify(next)])
    }
  }

  return {
    mine,

    async namedBy(tx, accountId, run) {
      const all = new Map<string, NameToFind>()
      for await (const { names } of ofRun(tx, accountId, run, await listed(tx, accountId))) {
        for (const { path, isNew } of names) all.set(path, { path, isNew: isNew || !!all.get(path)?.isNew })
        if (all.size >= MAX_LOOKED_UP) break
      }
      return [...all.values()].slice(0, MAX_LOOKED_UP)
    },

    async heardFiles(tx, accountId, run, { repository, commit, files }) {
      const told = new Map(files.map(file => [file.path, file.mark]))
      const all = await listed(tx, accountId)
      for await (const { suggestion, names } of ofRun(tx, accountId, run, all)) {
        if (suggestion.read) continue
        const marked = names.flatMap(({ path, isNew, sure }) => {
          const mark = told.get(path)
          return mark && (sure || mark === 'there') ? [{ path, mark: mark === 'new' && !isNew ? ('not_found' as const) : mark }] : []
        })
        const read: FilesRead = { repository, commit, files: marked }
        await save(tx, accountId, { ...suggestion, read })
        const accepted = acceptedIn(suggestion)
        if (accepted && !all.some(item => item.read && item.run && item.run > run && acceptedIn(item) === accepted)) await keepOnRecord(tx, accountId, accepted, read, suggestion.made !== null)
      }
    },

    async record(tx, { accountId, project }, id) {
      for (const [kind, collection] of KINDS) {
        const found = await store.read(accountId, collection, id, tx)
        if (!found) continue
        const data = found.data as unknown as Record<string, unknown>
        return data['project'] === project ? openRecord(kind, id, found.data.key, data) : null
      }
      return null
    },

    async suggestText(tx, place, record, written, why) {
      const open = (await mine(tx, place)).find(item => item.of === record.id && isOpen(item)) ?? null
      refuseOver(fewestChanges(record.body, written.body))
      const changes = changesBetween(record, written, open?.changes ?? [])
      refuseOver(changes.length)
      const decided = open?.changes.filter(change => !isOpen(change)) ?? []
      if (!open && !changes.length) return null
      const all = [...decided, ...changes]
      const state = settledState(all)
      const next = { ...(open ?? fresh(place, record.kind, why)), run: place.run ?? null, of: record.id, why, state, changes: all, ...UNREAD, updatedAt: now(), decidedAt: state === 'open' ? null : now() }
      return open ? save(tx, place.accountId, next) : create(tx, place, next)
    },

    async suggestRecord(tx, place, kind, record, why, replaces, tests = null) {
      const all = (await mine(tx, place)).filter(item => item.project === place.project)
      const open = replaces ? all.find(item => item.id === replaces && isOpen(item) && !item.of && item.kind === kind) : null
      if (replaces && !open) throw new HttpError(409, 'already_decided', 'That suggestion was already accepted, rejected or taken back.')
      const named = open ? [] : all.filter(item => item.run === (place.run ?? null) && item.kind === kind && !item.of && isOpen(item) && item.record?.title === record.title)
      const sent = named.length ? contentMark([record, tests]) : null
      const same = named.find(item => contentMark([item.record, item.tests]) === sent)
      if (same) return same
      if (!open && all.filter(item => !item.of && isOpen(item)).length >= MAX_NEW) throw new HttpError(422, 'too_many_suggestions', `There are already ${MAX_NEW} new records waiting for the person. Stop here and let them decide.`)
      const next = { ...(open ?? fresh(place, kind, why)), run: place.run ?? null, why, record, ...(tests && { tests }), ...UNREAD, updatedAt: now() }
      return open ? save(tx, place.accountId, next) : create(tx, place, next)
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

type Answer = Omit<DecideResult, 'decision'>

const answer = (suggestion: string, outcome: DecideResult['outcome'], more: Partial<Answer> = {}): Answer => ({ suggestion, change: null, outcome, record: null, message: null, ...more })

const refuse = (message: string) => new HttpError(409, 'undo_too_late', message)

type Done = {
  texts: { kind: FactoryKind; id: string; before: SpecText; after: SpecText; session?: string | null; textBefore?: TextAuthor }[]
  made: { kind: FactoryKind; id: string; rev: number }[]
  settled: { id: string; changes: string[] | null }[]
}

type Seen = { found: Draft<(typeof COLLECTION)[FactoryKind]> | null; record: DecideResult['record']; before: SpecText; stale: Set<SuggestedChange> }

const textByOf = (data: object): TextAuthor | undefined => ('textBy' in data ? (data.textBy as TextAuthor | undefined) : undefined)

type Accepted = Pick<SpecVersion, 'session' | 'revision'> & { id: string; kind: SpecKind; from: AgentStep | undefined; before: SpecText; after: SpecText; textBefore: TextAuthor | undefined; textBy: TextAuthor | undefined }

type Kept = { suggestions: Map<string, FactorySuggestion>; texts: Map<string, Seen>; accepted: Accepted[] }

const isSpecKind = (kind: FactoryKind): kind is SpecKind => kind === 'requirement' || kind === 'blueprint'

const sameConnection = (a: AgentStep | undefined, b: AgentStep | undefined): boolean => a?.agent.id === b?.agent.id && a?.by === b?.by

type SuggestionSteps = {
  about(tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<About>
  aboutDecision(tx: Tx, accountId: AccountId, decision: string): Promise<About>
  decide(tx: Tx, actor: Actor, decision: 'accept' | 'reject', asked: Pick<z.infer<typeof decideInput>, 'requestId' | 'items'>): Promise<DecideResult[]>
  undo(tx: Tx, actor: Actor, decision: string): Promise<void>
}

const decisionOf = async (tx: Tx, { workspace, person }: Actor, id: string) => {
  const { rows: [row] } = await tx.query<{ undo: Done; undone_at: Date | null }>(
    'select undo, undone_at from factory_decisions where account_id = $1 and id = $2 and coalesce(person, account_id) = $3',
    [workspace, id, person],
  )
  if (!row) throw notFound()
  return row
}


export function createSuggestionSteps(factory: Factory): SuggestionSteps {
  const { platform, records, store, revisions } = factory
  const now = () => platform.clock.now().toISOString()

  const read = async (tx: Tx, accountId: AccountId, id: string): Promise<FactorySuggestion | null> => {
    const found = await records.get(accountId, SUGGESTIONS, id, { tx })
    return found?.data && !found.deleted ? ({ ...found.data, id } as FactorySuggestion) : null
  }

  const projectsOfSuggestions = async (tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<string[]> => {
    const waiting = new Set(ids)
    const seen = new Set<string>()
    const projects = new Set<string>()
    for (const candidate of waiting) {
      seen.add(candidate)
      const suggestion = await read(tx, accountId, candidate)
      if (!suggestion) {
        if (ids.includes(candidate)) throw notFound()
        continue
      }
      const { kind, of, made, record, tests, project } = suggestion
      if (!project) throw notFound()
      projects.add(project)
      const references = [
        [COLLECTION[kind], of], [COLLECTION[kind], made], [COLLECTION[kind], record?.parent], ['blueprints', record?.blueprint],
        ...(record?.requirements ?? []).map(id => ['requirements', id]),
        ...(record?.blockedBy ?? []).map(id => ['workOrders', id]),
        ...(record?.checks ?? []).map(({ requirement }) => ['requirements', requirement]),
        ...(tests?.cases ?? []).map(id => ['testCases', id]),
      ] as const
      const linked = references.flatMap(([collection, id]) => {
        if (!id) return []
        if (isSuggestionId(id)) {
          if (!seen.has(id)) waiting.add(id)
          return []
        }
        return [[collection!, id] as const]
      })
      for (const linkedProject of await projectsOf(records, tx, accountId, { linked })) projects.add(linkedProject)
    }
    return [...projects]
  }

  const about: SuggestionSteps['about'] = async (tx, accountId, ids) => {
    const found = await records.list(accountId, SUGGESTIONS, { tx, ids: [...ids], fields: ['kind', 'of', 'made'] })
    const named: Record<string, readonly string[]> = { [SUGGESTIONS]: ids, projects: await projectsOfSuggestions(tx, accountId, ids) }
    for (const [kind, collection] of KINDS) {
      const linked = found.flatMap(({ data }) => (data?.kind === kind ? [data.of, data.made].filter(id => typeof id === 'string') : []))
      if (linked.length) named[collection] = (await records.list(accountId, collection, { tx, ids: linked, fields: ['project'] })).flatMap(({ id, data, deleted }) => (data && !deleted ? [id] : []))
    }
    return named
  }

  const aboutDecision: SuggestionSteps['aboutDecision'] = async (tx, accountId, decision) => {
    const { rows } = await tx.query<{ undo: Done }>('select undo from factory_decisions where account_id = $1 and id = $2', [accountId, decision])
    return about(tx, accountId, rows[0]?.undo.settled.map(({ id }) => id) ?? [decision])
  }

  const refOf = async (tx: Tx, accountId: AccountId, kind: FactoryKind, id: string | null): Promise<DecideResult['record']> => {
    const found = id ? await store.read(accountId, COLLECTION[kind], id, tx) : null
    return found && { kind, id: found.id, key: found.data.key }
  }

  const see = async (tx: Tx, accountId: AccountId, kind: FactoryKind, of: string): Promise<Seen> => {
    const found = await store.read(accountId, COLLECTION[kind], of, tx)
    return { found, record: found && { kind, id: found.id, key: found.data.key }, before: textOf((found?.data ?? {}) as unknown as Record<string, unknown>), stale: new Set() }
  }

  const decideChanges = async (tx: Tx, accountId: AccountId, suggestion: FactorySuggestion, decision: 'accept' | 'reject', only: readonly string[] | undefined, done: Done, kept: Kept): Promise<Answer[]> => {
    const of = suggestion.of ?? ''
    const place = `${suggestion.kind} ${of}`
    const named = only && new Set(only)
    const wanted = suggestion.changes.filter(change => (named ? named.has(change.id) : isOpen(change)))
    const seen = kept.texts.get(place) ?? await see(tx, accountId, suggestion.kind, of)
    kept.texts.set(place, seen)
    const { found, record, before, stale } = seen
    const blocked = (message: string) => wanted.map(change => answer(suggestion.id, 'blocked', { change: change.id, record, message }))
    if (decision === 'accept' && !found) return blocked(`This ${NOUN[suggestion.kind]} was deleted.`)
    if (decision === 'accept' && found?.data.archivedAt) return blocked(`${found.data.key} is archived. Restore it first.`)
    const results: Answer[] = []
    const decided = new Map<string, SuggestionState>()
    let value = before
    const isStale = (change: SuggestedChange) => results.push(answer(suggestion.id, 'stale', { change: change.id, record, message: STALE }))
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
      if (value === before && stale.has(change)) {
        isStale(change)
        continue
      }
      const { fit, value: next } = applyChange(value, change, suggestion.changes)
      if (fit === 'stale') {
        if (value === before) stale.add(change)
        isStale(change)
        continue
      }
      value = next
      decided.set(change.id, 'accepted')
      results.push(answer(suggestion.id, 'accepted', { change: change.id, record }))
    }
    if (value !== before && found) {
      const { kind, from } = suggestion
      const text = { title: title.parse(value.title), body: body.parse(value.body), ...(kind !== 'blueprint' && { criteria: criteria.parse(value.criteria) }) }
      const after = { ...value, ...text }
      const original = isSpecKind(kind) ? versionTextOf(found.data) : before
      const last = kept.accepted.findLast(item => item.id === of)
      const own = last && sameConnection(last.from, from) ? last : undefined
      const isWhole = isSpecKind(kind) && isReplaced((own?.before ?? original).body, after.body)
      const { data } = await store.wordsOf(tx, from?.agent, () => store.patch(tx, accountId, COLLECTION[kind], of, { ...text, ...(kind === 'blueprint' && suggestion.read && { read: suggestion.read }), ...(isWhole && { textBy: from }), updatedAt: now() }))
      if (own) Object.assign(own, { after, textBy: textByOf(data), session: suggestion.session ?? null })
      else if (isSpecKind(kind)) {
        kept.accepted.push({
          id: of, kind, from, before: original, after, textBefore: textByOf(found.data), textBy: textByOf(data), session: suggestion.session ?? null, revision: 'revision' in data ? data.revision : null,
        })
      }
      const known = done.texts.find(item => item.id === of)
      if (known) {
        known.after = after
        known.session = suggestion.session
      } else {
        done.texts.push({ kind, id: of, before: original, after, session: suggestion.session, textBefore: textByOf(found.data) })
      }
    }
    if (decided.size) {
      kept.texts.delete(place)
      kept.suggestions.delete(suggestion.id)
      const changes = suggestion.changes.map(change => ({ ...change, ...(decided.has(change.id) && { state: decided.get(change.id) ?? change.state, decidedAt: now() }) }))
      const state = settledState(changes)
      done.settled.push({ id: suggestion.id, changes: [...decided.keys()] })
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

  const approvedCriteria = async (tx: Tx, accountId: AccountId, { blueprint: id, blueprintRevision: writtenFrom }: SuggestedRecord, writer: string): Promise<CriterionSource[]> => {
    const blueprint = id ? await store.read(accountId, 'blueprints', id, tx) : null
    const approved = blueprint?.data.approved
    if (!approved) return []
    if (writtenFrom !== undefined && writtenFrom !== approved.revision) throw new HttpError(409, 'revision_changed', `This was written from revision ${writtenFrom} of ${blueprint.data.key}, and revision ${approved.revision} is approved now. Ask ${writer} to write it again.`)
    const sources: CriterionSource[] = []
    for (const pin of approved.requirements) for (const criterion of (await revisions.one(accountId, pin.id, pin.revision, tx))?.criteria ?? []) sources.push({ requirement: pin.id, criterion })
    return sources
  }

  const makeTestCase = async (tx: Tx, accountId: AccountId, { project, title: name, body: text, checks = [], proof, preconditions, steps }: SuggestedRecord & { project: string }): Promise<{ id: string }> => {
    const found = new Map<string, Checked>()
    for (const { requirement } of checks) {
      const record = await store.read(accountId, 'requirements', requirement, tx)
      if (record) found.set(requirement, record.data)
    }
    const problem = outdated(checks, id => found.get(id))
    if (problem) throw new HttpError(409, 'criterion_changed', problem)
    const [first, second] = checks.map(({ requirement, criterion }) => ({ requirement, criterion }))
    return createTestCaseIn(factory, tx, accountId, { project, title: name, body: text, preconditions, steps, ...first, also: second, proof })
  }

  const madeCases = async (tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<string[]> => {
    const made: string[] = []
    for (const id of ids) made.push((isSuggestionId(id) ? (await read(tx, accountId, id))?.made : null) ?? id)
    return [...new Set(made)]
  }

  const make = async (tx: Tx, accountId: AccountId, { project, kind, tests, from }: FactorySuggestion, record: SuggestedRecord, links: { parent: string | null; requirements: string[]; blockedBy: string[] }): Promise<{ id: string }> => {
    const text = { project, title: record.title, body: record.body }
    const made = from ? { textBy: from } : {}
    if (kind === 'requirement') return createRequirementIn(factory, tx, accountId, { ...text, criteria: withLastingIds(record.criteria, []), parent: links.parent, section: requirementSection.parse(record.section) }, made)
    if (kind === 'blueprint') return createBlueprintIn(factory, tx, accountId, { ...text, requirements: links.requirements, parent: links.parent, section: blueprintSection.parse(record.section) }, made)
    if (kind === 'testCase') return makeTestCase(tx, accountId, { ...record, project })
    return createWorkOrderIn(factory, tx, accountId, { ...text, criteria: withLastingIds(record.criteria, await approvedCriteria(tx, accountId, record, from?.agent.name ?? 'Legan')), outOfScope: record.outOfScope ?? '', blueprint: record.blueprint ?? '', blockedBy: links.blockedBy, tests: tests && { ...tests, cases: await madeCases(tx, accountId, tests.cases) } })
  }

  const decideRecord = async (tx: Tx, accountId: AccountId, suggestion: FactorySuggestion, decision: 'accept' | 'reject', seen: string | undefined, done: Done): Promise<Answer> => {
    const { id, record, kind } = suggestion
    if (!isOpen(suggestion)) return answer(id, suggestion.state === 'accepted' ? 'accepted' : 'rejected', { record: await refOf(tx, accountId, kind, suggestion.made) })
    const settle = (state: 'accepted' | 'rejected', made: string | null) => {
      done.settled.push({ id, changes: null })
      return store.put(tx, accountId, SUGGESTIONS, id, { ...suggestion, state, made, updatedAt: now(), decidedAt: now() })
    }
    if (decision === 'reject') {
      await settle('rejected', null)
      return answer(id, 'rejected')
    }
    if (!record) throw new Error(`The suggestion ${id} has no record.`)
    if (seen && seen !== contentMark(record)) return answer(id, 'blocked', { message: `This changed while you read it: ${quoted(record.title)}. Open it again, then decide.` })
    const parent = await real(tx, accountId, record.parent ? [record.parent] : [])
    const requirements = await real(tx, accountId, record.requirements ?? [])
    const blockedBy = await real(tx, accountId, record.blockedBy ?? [])
    const waiting = [parent, requirements, blockedBy].find(item => item.waiting)?.waiting
    if (waiting) return answer(id, 'blocked', { message: `Accept ${quoted(waiting.record?.title ?? '')} first.` })
    try {
      const made = await store.wordsOf(tx, suggestion.from?.agent, () => make(tx, accountId, suggestion, record, { parent: parent.ids[0] ?? null, requirements: requirements.ids, blockedBy: blockedBy.ids }))
      if (kind === 'blueprint' && suggestion.read) await store.patch(tx, accountId, 'blueprints', made.id, { read: suggestion.read })
      await settle('accepted', made.id)
      done.made.push({ kind, id: made.id, rev: (await store.require(accountId, COLLECTION[kind], made.id, tx)).rev })
      return answer(id, 'accepted', { record: await refOf(tx, accountId, kind, made.id) })
    } catch (error) {
      if (error instanceof HttpError && error.status < 500) return answer(id, 'blocked', { message: error.message })
      throw error
    }
  }

  const decide: SuggestionSteps['decide'] = async (tx, actor, decision, asked) => {
    const accountId = actor.workspace
    const id = actor.agent || actor.person !== accountId ? newId('dcs', platform.clock.now().getTime()) : asked.requestId
    const items = asked.items.map((item): DecideAsk => ({ suggestion: item.suggestion, ...(item.changes && { changes: item.changes }), ...(item.seen && { seen: item.seen }) }))
    const done: Done = { texts: [], made: [], settled: [] }
    await records.mutate(accountId, ORIGIN, [], { tx })
    const { rowCount } = await tx.query('select 1 from factory_decisions where account_id = $1 and id = $2', [accountId, id])
    if (rowCount) throw new HttpError(409, 'decision_exists', 'Another decision already uses this id. Try again.')
    const results = new Map<DecideAsk, Answer[]>()
    const kept: Kept = { suggestions: new Map(), texts: new Map(), accepted: [] }
    let left = [...items]
    while (left.length) {
      const blocked: DecideAsk[] = []
      for (const item of left) {
        const suggestion = kept.suggestions.get(item.suggestion) ?? await read(tx, accountId, item.suggestion)
        if (suggestion?.of) kept.suggestions.set(item.suggestion, suggestion)
        const made = !suggestion
          ? [answer(item.suggestion, 'blocked', { message: 'This suggestion is gone.' })]
          : suggestion.of ? await decideChanges(tx, accountId, suggestion, decision, item.changes, done, kept) : [await decideRecord(tx, accountId, suggestion, decision, item.seen, done)]
        results.set(item, made)
        if (made.some(result => result.outcome === 'blocked')) blocked.push(item)
      }
      if (blocked.length === left.length) break
      left = blocked
    }
    for (const { from, ...change } of kept.accepted) await writeVersions(factory, tx, accountId, { ...change, reason: 'suggestion', by: from?.by ?? 'legan', agent: from?.agent, acceptedBy: actor.person, restoredFrom: null })
    for (const item of done.made) item.rev = (await store.require(accountId, COLLECTION[item.kind], item.id, tx)).rev
    if (done.settled.length) await tx.query('insert into factory_decisions (account_id, id, undo, created_at, person) values ($1, $2, $3, $4, $5)', [accountId, id, JSON.stringify(done), platform.clock.now(), actor.person])
    return items.flatMap(item => results.get(item) ?? []).map(result => ({ decision: id, ...result }))
  }

  const usedElsewhere = async (tx: Tx, accountId: AccountId, made: ReadonlySet<string>): Promise<boolean> => {
    if (!made.size) return false
    for (const collection of [...Object.values(COLLECTION), 'factoryComments', SUGGESTIONS] as const) {
      for (const { id, data, deleted } of await records.list(accountId, collection, { tx })) {
        if (!data || deleted || made.has(id)) continue
        const { made: own, tests: _tests, ...rest } = data as Record<string, unknown>
        if (own && made.has(String(own))) continue
        const text = JSON.stringify(rest)
        if ([...made].some(one => text.includes(`"${one}"`))) return true
      }
    }
    return false
  }

  const undo: SuggestionSteps['undo'] = async (tx, actor, id) => {
    const accountId = actor.workspace
    const agent = stepOf(records, actor)?.agent
    await records.mutate(accountId, ORIGIN, [], { tx })
    const row = await decisionOf(tx, actor, id)
    if (row.undone_at) return
    const { texts, made, settled } = row.undo
    for (const { kind, id: of, after } of texts) {
      const found = await store.read(accountId, COLLECTION[kind], of, tx)
      if (!found) throw refuse('This can’t be undone, because the record was deleted.')
      const current = isSpecKind(kind) ? versionTextOf(found.data) : textOf(found.data as unknown as Record<string, unknown>)
      if (contentMark(current) !== contentMark(after)) throw refuse(`This can’t be undone, because ${found.data.key} changed since. Your newer text is kept.`)
    }
    for (const { kind, id: one, rev } of made) {
      const found = await store.read(accountId, COLLECTION[kind], one, tx)
      if (!found) throw refuse('This can’t be undone, because a record it made was deleted.')
      if (found.rev !== rev) throw refuse(`This can’t be undone, because ${found.data.key} changed since. Archive it if you don’t need it.`)
    }
    if (await usedElsewhere(tx, accountId, new Set(made.map(item => item.id)))) throw refuse('This can’t be undone, because a record it made is used elsewhere now.')
    const reopened = new Map<string, FactorySuggestion>()
    const open = (await records.list(accountId, SUGGESTIONS, { tx })).flatMap(({ id: one, data }) => (data?.state === 'open' && data.of ? [{ id: one, session: data.session, of: data.of, from: data.from }] : []))
    for (const { id: one, changes } of settled) {
      const suggestion = reopened.get(one) ?? await read(tx, accountId, one)
      if (!suggestion) throw refuse('This can’t be undone, because the suggestion is gone.')
      if (open.some(item => item.id !== one && item.of === suggestion.of && item.session === suggestion.session && sameConnection(item.from, suggestion.from))) throw refuse('This can’t be undone, because the agent has made newer suggestions here.')
      reopened.set(one, {
        ...suggestion, state: 'open', made: null, updatedAt: now(), decidedAt: null,
        changes: changes ? suggestion.changes.map(change => (changes.includes(change.id) ? { ...change, state: 'open' as const, decidedAt: null } : change)) : suggestion.changes,
      })
    }
    for (const { kind, id: of, before, after, session, textBefore } of texts) {
      const isSpec = isSpecKind(kind)
      const textAfter = isSpec ? textByOf((await store.require(accountId, COLLECTION[kind], of, tx)).data) : undefined
      const { data } = await store.patch(tx, accountId, COLLECTION[kind], of, { title: before.title, body: before.body, ...(kind !== 'blueprint' && { criteria: before.criteria }), ...(isSpec && { textBy: textBefore }), updatedAt: now() })
      if (isSpec) {
        await writeVersions(factory, tx, accountId, { id: of, kind, before: after, after: before, reason: 'undo', by: actor.person, agent, textBefore: textAfter, textBy: textBefore, session: session ?? null, restoredFrom: null, revision: 'revision' in data ? data.revision : null })
      }
    }
    for (const { kind, id: one } of made) await store.remove(tx, accountId, COLLECTION[kind], one)
    for (const suggestion of reopened.values()) await store.put(tx, accountId, SUGGESTIONS, suggestion.id, suggestion)
    await tx.query('update factory_decisions set undone_at = $3 where account_id = $1 and id = $2', [accountId, id, platform.clock.now()])
  }

  return { about, aboutDecision, decide, undo }
}

export function createSuggestionLane({ requireReader, actions: { suggest } }: WithActions): Lane {
  return {
    routes(app) {
      app.post('/factory/suggestions/decide', takesUpTo(MAX_DECIDE_REQUEST), async c => {
        const reader = await requireReader(c)
        const { decision, ...input } = pageInput.parse(await c.req.json())
        return c.json({ results: await suggest[decision](reader, input) })
      })

      app.post('/factory/suggestions/undo', async c => {
        await suggest.undo(await requireReader(c), await c.req.json())
        return c.json({})
      })
    },
  }
}
