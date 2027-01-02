import { z } from 'zod'
import type { DecideResult, FactorySuggestion, SuggestedRecord } from '../../../../../shared/index.ts'
import { HttpError, type Tx } from '../../../platform/index.ts'
import type { Actor, AgentActor, Caller } from '../actor.ts'
import { approvalIn, refuseEditedFor, unapprovedWords } from '../blueprints.ts'
import { repeatIn, type Text } from '../caseWords.ts'
import { body, criteria, longText, recordId, requestId, title } from '../content.ts'
import type { Factory } from '../context.ts'
import { markOf } from '../revisions.ts'
import { ORIGIN, idFrom, notFound, within } from '../store.ts'
import { COLLECTION, createSuggestions, createSuggestionSteps, decideInput, isSuggestionId, NOUN, openRecord, ownRecord, undoInput, withOpen, type Place } from '../suggestions.ts'
import { createSwitch, requireOn } from '../switch.ts'

const why = z.string().trim().min(1).max(1000)
const criteriaTexts = z.array(z.string().trim().min(1).max(2000)).max(100)
const textInput = z.object({ requestId, kind: z.enum(['requirement', 'blueprint']), mark: z.string().min(1).max(64), title: title.optional(), body: body.optional(), criteria: criteriaTexts.optional(), why })
const newRecord = { requestId, project: recordId, title, body, replaces: recordId.optional(), why }
const parent = recordId.optional()
const recordInput = z.discriminatedUnion('kind', [
  z.object({ ...newRecord, kind: z.literal('requirement'), criteria: criteriaTexts.optional(), section: z.enum(['overview', 'features']).optional(), parent }),
  z.object({ ...newRecord, kind: z.literal('blueprint'), section: z.enum(['containers', 'components', 'features']).optional(), parent, requirements: z.array(recordId).max(50).optional() }),
  z.object({ ...newRecord, kind: z.literal('workOrder'), criteria: criteriaTexts.optional(), outOfScope: longText.optional(), blueprint: recordId, blockedBy: z.array(recordId).max(20).optional() }),
])
const takeBackInput = z.object({ requestId })

type NewRecord = z.output<typeof recordInput>

export type SuggestActions = {
  accept(actor: Actor, input: z.input<typeof decideInput>): Promise<DecideResult[]>
  reject(actor: Actor, input: z.input<typeof decideInput>): Promise<DecideResult[]>
  undo(actor: Actor, input: z.input<typeof undoInput>): Promise<void>
  one(tx: Tx, caller: Caller, id: string): Promise<FactorySuggestion | null>
  text(actor: AgentActor, id: string, input: z.input<typeof textInput>): Promise<{ suggestion: string | null }>
  record(actor: AgentActor, input: z.input<typeof recordInput>): Promise<{ suggestion: string }>
  takeBack(actor: AgentActor, id: string, input: z.input<typeof takeBackInput>): Promise<{ suggestion: string }>
}

const COPIED = 'a test case of this project word for word, so nothing was suggested. Whoever builds the work must not learn how it is tested. Describe what the product should do, not the test.'

const refuseArchived = ({ key, archivedAt }: { key: string; archivedAt?: string | null | undefined }): void => {
  if (archivedAt) throw new HttpError(422, 'record_archived', `${key} is archived, so nothing can be suggested for it.`)
}

export function createSuggestActions(factory: Factory): SuggestActions {
  const { records, store } = factory
  const steps = createSuggestionSteps(factory)
  const suggestions = createSuggestions(factory)
  const off = createSwitch(records)
  const inProject = within(store)

  const decide = async (actor: Actor, decision: 'accept' | 'reject', input: z.input<typeof decideInput>): Promise<DecideResult[]> => {
    const { requestId: request, items } = decideInput.parse(input)
    return store.onceFor(actor, { about: tx => steps.about(tx, actor.workspace, items.map(item => item.suggestion)) }, `suggestions:${records.replayKey(actor, request)}`, tx => steps.decide(tx, actor, decision, { requestId: request, items }))
  }

  const placeOf = ({ workspace, person, agent }: Caller, project: string): Place => ({ accountId: workspace, project, from: { by: person, agent: records.signatureOf(agent) } })

  async function refuseCopied(tx: Tx, { accountId, project }: Place, text: Text, reason: string, before: Text | null = null): Promise<void> {
    const here = { records, tx, accountId, project }
    const repeat = await repeatIn(here, text, before && { text: before, isKnown: true }) ?? (await repeatIn(here, { title: reason }, null) && 'The reason repeats')
    if (repeat) throw new HttpError(422, 'test_case_copied', `${repeat} ${COPIED}`)
  }

  async function approvedRevision(tx: Tx, { workspace: accountId, still }: AgentActor, project: string, id: string): Promise<number> {
    if (isSuggestionId(id)) throw notFound()
    const [blueprint] = await inProject(tx, accountId, 'blueprints', project, [id], 'The blueprint')
    if (!blueprint) throw notFound()
    const { data } = blueprint
    refuseArchived(data)
    const approval = await approvalIn(factory, tx, accountId, id, data)
    if (!approval) throw new HttpError(409, 'blueprint_not_approved', unapprovedWords(data.key))
    await refuseEditedFor(tx, still, { id, key: data.key }, approval)
    return approval.revision
  }

  async function recordOf(tx: Tx, actor: AgentActor, place: Place, input: NewRecord): Promise<SuggestedRecord> {
    const { accountId, project } = place
    const mine = await suggestions.mine(tx, place)
    const { replaces } = input
    if (replaces !== undefined && !mine.some(item => item.id === replaces && item.kind === input.kind && item.project === project && !item.of)) throw notFound()
    const waitsFor = (ids: readonly string[]): ReadonlySet<string> => {
      const all = new Set(ids)
      for (const id of all) {
        const record = mine.find(item => item.id === id && item.state === 'open')?.record
        for (const next of [record?.parent, ...(record?.blockedBy ?? [])]) if (next) all.add(next)
      }
      return all
    }
    const unlooped = (field: 'parent' | 'blocked_by', ids: string[]): string[] => {
      if (replaces !== undefined && waitsFor(ids).has(replaces)) throw new HttpError(422, 'suggestion_waits_for_itself', `${field} leads back to ${replaces}, the suggestion you are replacing, so the person could never accept it. Give another ${field}, or leave it out.`)
      return ids
    }
    const linked = async (kind: NewRecord['kind'], ids: readonly string[]): Promise<string[]> => {
      const real = ids.filter(id => !isSuggestionId(id))
      await inProject(tx, accountId, COLLECTION[kind], project, real, `A ${NOUN[kind]} that this names`)
      return [...new Set(ids.map(id => {
        if (!isSuggestionId(id)) return id
        if (!mine.some(item => item.id === id)) throw notFound()
        const own = ownRecord(mine, project, id, kind)
        if (!own) throw new HttpError(409, 'suggestion_closed', `${id} is not an open suggestion of yours for a ${NOUN[kind]} in this project.`)
        return own
      }))]
    }
    const listed = input.kind === 'blueprint' ? [] : (input.criteria ?? []).map((text, at) => ({ id: `c${at + 1}`, text }))
    const common = { title: input.title, body: input.body, criteria: criteria.parse(listed) }
    if (input.kind === 'workOrder') return { ...common, blueprint: input.blueprint, blueprintRevision: await approvedRevision(tx, actor, project, input.blueprint), outOfScope: input.outOfScope ?? '', blockedBy: unlooped('blocked_by', await linked('workOrder', input.blockedBy ?? [])) }
    const [under = null] = unlooped('parent', await linked(input.kind, input.parent === undefined ? [] : [input.parent]))
    return { ...common, section: input.section ?? 'features', parent: under, ...(input.kind === 'blueprint' && { requirements: await linked('requirement', input.requirements ?? []) }) }
  }

  return {
    accept: (actor, input) => decide(actor, 'accept', input),
    reject: (actor, input) => decide(actor, 'reject', input),
    async undo(actor, input) {
      const { requestId: request, decision } = undoInput.parse(input)
      await store.onceFor(actor, { about: tx => steps.aboutDecision(tx, actor.workspace, decision) }, `suggestions-undo:${records.replayKey(actor, request)}`, async tx => {
        await steps.undo(tx, actor, decision)
        return {}
      })
    },

    async one(tx, { workspace }, id) {
      await requireOn(off, tx, workspace)
      const found = await records.get(workspace, 'factorySuggestions', id, { tx })
      return found?.data && !found.deleted ? { ...found.data, id } as FactorySuggestion : null
    },

    async text(actor, given, input) {
      const id = idFrom(given)
      const { requestId: request, kind, mark, why: reason, ...written } = textInput.parse(input)
      return store.onceFor(actor, { about: { [COLLECTION[kind]]: [id] } }, `suggest-text:${id}:${records.replayKey(actor, request)}`, async tx => {
        await records.mutate(actor.workspace, ORIGIN, [], { tx })
        const { data } = await store.require(actor.workspace, COLLECTION[kind], id, tx)
        const { key, project } = data
        if (markOf(data) !== mark) throw new HttpError(409, 'record_changed', `${key} changed since you read it, so nothing was suggested. Read it again, then suggest against the text it has now.`)
        refuseArchived(data)
        if (kind === 'blueprint' && written.criteria) throw new HttpError(422, 'no_criteria', 'A blueprint has no acceptance criteria. They belong to its requirements.')
        const place = placeOf(actor, project)
        const record = { ...openRecord(kind, id, key, { ...data }), kind }
        const working = withOpen(record, (await suggestions.mine(tx, place)).find(item => item.of === id && item.state === 'open') ?? null)
        await refuseCopied(tx, place, { ...written, criteria: written.criteria?.map(text => ({ text })) }, reason, working)
        const suggestion = await suggestions.suggestText(tx, place, record, { title: written.title ?? working.title, body: written.body ?? working.body, criteria: written.criteria ?? null }, reason)
        return { suggestion: suggestion?.id ?? null }
      })
    },

    async record(actor, input) {
      const asked = recordInput.parse(input)
      return store.onceFor(actor, { about: { projects: [asked.project] } }, `suggest-record:${records.replayKey(actor, asked.requestId)}`, async tx => {
        await records.mutate(actor.workspace, ORIGIN, [], { tx })
        const place = placeOf(actor, asked.project)
        const record = await recordOf(tx, actor, place, asked)
        await refuseCopied(tx, place, record, asked.why)
        const { id: suggestion } = await suggestions.suggestRecord(tx, place, asked.kind, record, asked.why, asked.replaces ?? null)
        await store.tellSuggestion(tx, actor.workspace, suggestion)
        return { suggestion }
      })
    },

    async takeBack(actor, given, input) {
      const id = idFrom(given)
      const { requestId: request } = takeBackInput.parse(input)
      return store.onceFor(actor, { about: { factorySuggestions: [id] } }, `suggest-take-back:${id}:${records.replayKey(actor, request)}`, async tx => {
        const place = placeOf(actor, '')
        if (!(await suggestions.mine(tx, place)).some(item => item.id === id)) throw notFound()
        if (!(await suggestions.takeBack(tx, place, id))) throw new HttpError(409, 'already_decided', 'That suggestion was already accepted, rejected or taken back, so there is nothing to take back.')
        return { suggestion: id }
      })
    },
  }
}
