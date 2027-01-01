import { recordScope, requireFactory } from './access.ts'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { HttpError, parseId, takesUpTo, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import type { Block, Criterion, DataOf, KnownCases, OrderSource, RunState, SpecPin, SpecRevisionContent, WorkAttempt, WorkDelivery, WorkLine, WorkOrder, WorkOrderStage, WorkPins, WorkReview } from '../../../../shared/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import { body, criteria, labels, links, longText, oneRecord, place, priority, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { askForPairs, askToCompare, leavesFits, startsToWait } from './fits.ts'
import { issueResult } from './issues.ts'
import { askToLook } from './line.ts'
import { waitedFor } from './pulls.ts'
import { isOnTheMove } from './moving.ts'
import { revisionId, type Revisions } from './revisions.ts'
import { stopDelivery, stopPresses } from './unwanted.ts'
import { stageOf } from './stage.ts'
import { idIn, notFound, type Draft, type FactoryStore } from './store.ts'

export type AttemptInputs = {
  order: WorkOrder
  n: number
  repository: string
  title: string
  body: Block[]
  outOfScope: string
  criteria: Criterion[]
  pins: WorkPins
  blueprint: SpecRevisionContent
  requirements: SpecRevisionContent[]
}

export type OrderFact = { attempt: WorkAttempt } | { review: WorkReview } | { delivery: WorkDelivery }

export type Orders = {
  lock(tx: Tx, accountId: AccountId, id: string): Promise<WorkOrder>
  startAttempt(tx: Tx, accountId: AccountId, id: string, options?: { moves?: boolean | undefined; resolve?: boolean | undefined }): Promise<AttemptInputs>
  record(tx: Tx, accountId: AccountId, fact: OrderFact): Promise<WorkOrder>
  line(tx: Tx, accountId: AccountId, id: string, line: WorkLine | null, ended?: WorkLine['why']): Promise<WorkOrder>
}

type Gate = 'open' | 'building' | 'review' | 'accepted' | 'undelivered' | 'delivering' | 'delivered' | 'closed' | 'canceled'

const GATE: Record<WorkOrderStage, Gate> = {
  draft: 'open',
  ready: 'open',
  failed: 'open',
  changes_requested: 'open',
  queued: 'building',
  running: 'building',
  needs_input: 'building',
  review: 'review',
  accepted: 'accepted',
  delivery_failed: 'undelivered',
  delivering: 'delivering',
  delivered: 'delivered',
  closed: 'closed',
  canceled: 'canceled',
}

type Refusals = Partial<Record<Gate, (key: string) => string>>

const canceled = (key: string) => `${key} is canceled. Reopen it first.`
const delivering = (key: string) => `${key} is being delivered. Wait for it to end.`

const START: Refusals = {
  building: key => `${key} is already being built.`,
  review: key => `Review the last attempt of ${key} before you build it again.`,
  accepted: key => `${key} is already accepted. Deliver it, or make a new work order.`,
  delivering,
  delivered: key => `${key} is already delivered. Make a new work order for more changes.`,
  canceled,
}

const acceptedAsIs = (key: string) => `${key} was accepted with the revisions it has. Make a new work order for the newer ones.`

const MOVE: Refusals = {
  building: key => `${key} is being built. Move it to newer revisions when the build ends.`,
  accepted: acceptedAsIs,
  undelivered: acceptedAsIs,
  closed: acceptedAsIs,
  delivering,
  delivered: key => `${key} was delivered with the revisions it has. Make a new work order for the newer ones.`,
  canceled,
}

const CANCEL: Refusals = {
  delivering,
  delivered: key => `${key} is already delivered, so it can’t be canceled.`,
}

const allow = (order: WorkOrder, refusals: Refusals): void => {
  const refusal = refusals[GATE[order.stage]]
  if (refusal) throw new HttpError(409, `work_order_${GATE[order.stage]}`, refusal(order.key))
}

const leavesLine = (order: WorkOrder): boolean => !!START[GATE[order.stage]] || !order.ready || !!order.archivedAt

const unreadable = (key: string, code: string) => new HttpError(422, code, `Part of ${key} can’t be read. Open it, change the text and try again.`)

type Ready = Pick<AttemptInputs, 'repository' | 'title' | 'body' | 'outOfScope' | 'criteria' | 'pins'>

const readyOf = (order: WorkOrder): Ready => {
  const { key, pins } = order
  const name = title.safeParse(order.title)
  if (!name.success) throw new HttpError(422, 'title_required', `Give ${key} a title of up to 300 characters first.`)
  const text = body.safeParse(order.body ?? [])
  if (!text.success) throw unreadable(key, 'invalid_body')
  if (!text.data.some(block => 'text' in block && typeof block.text === 'string' && block.text.trim())) throw new HttpError(422, 'body_required', `Write what ${key} should build first.`)
  const excluded = longText.safeParse(order.outOfScope ?? '')
  if (!excluded.success) throw unreadable(key, 'invalid_out_of_scope')
  const listed = criteria.safeParse(order.criteria ?? [])
  if (!listed.success) throw unreadable(key, 'invalid_criteria')
  if (!listed.data.length) throw new HttpError(422, 'criteria_required', `Add at least one acceptance criterion to ${key} first.`)
  const chosen = repository.safeParse(order.repository)
  if (!chosen.success || !chosen.data) throw new HttpError(422, 'repository_required', `Choose a repository for ${key} first.`)
  if (!pins) throw new HttpError(422, 'pins_required', `${key} has no blueprint yet. Pick an approved one first.`)
  return { repository: chosen.data, title: name.data, body: text.data, outOfScope: excluded.data, criteria: listed.data, pins }
}

const complete = (order: WorkOrder): boolean => {
  try {
    return !!readyOf(order)
  } catch (error) {
    if (error instanceof HttpError) return false
    throw error
  }
}

export const stageOfText = (data: Readonly<Record<string, unknown>>): Partial<WorkOrder> => {
  const order = data as WorkOrder
  return order.attempts || order.canceledAt ? {} : { stage: order.ready && complete(order) ? 'ready' : 'draft' }
}

type FactCollection = 'workAttempts' | 'workReviews' | 'workDeliveries'

export type Stores = { platform: Platform; records: WorkspaceHandle; store: FactoryStore; look?: typeof askToLook }

const stored = <T>(data: T): T => JSON.parse(JSON.stringify(data)) as T

function createFacts({ platform, records, store, look = askToLook }: Stores) {
  const read = async <C extends FactCollection>(tx: Tx, accountId: AccountId, collection: C, id: string | null): Promise<DataOf<C> | null> => {
    const found = id ? await records.get(accountId, collection, id, { tx }) : null
    return found && !found.deleted ? found.data : null
  }

  const save = async <C extends FactCollection>(tx: Tx, accountId: AccountId, collection: C, id: string, data: DataOf<C>): Promise<void> => {
    if (!isDeepStrictEqual(await read(tx, accountId, collection, id), stored(data))) await store.put(tx, accountId, collection, id, data)
  }

  const settle = async (tx: Tx, accountId: AccountId, order: WorkOrder, change: Partial<WorkOrder>, written: WorkAttempt | null = null): Promise<WorkOrder> => {
    const next = { ...order, ...change }
    const current = next.acceptedAttempt ?? next.latestAttempt
    const attempt = written && written.id === current ? stored(written) : await read(tx, accountId, 'workAttempts', current)
    const review = await read(tx, accountId, 'workReviews', attempt?.review ?? null)
    const delivery = await read(tx, accountId, 'workDeliveries', next.latestDelivery ?? null)
    const own = delivery?.attempt === current ? delivery : null
    const stage = stageOf({ canceled: !!next.canceledAt, ready: next.ready && complete(next), attempt, review, delivery: own, latest: delivery })
    const continuesResolution = !!attempt?.onto?.resolve && attempt.reason !== 'no_conflicts' && own?.state !== 'delivered'
    const patch = Object.fromEntries(Object.entries({ ...change, stage, ...((continuesResolution || order.continuesResolution) && { continuesResolution }), ...(next.line && leavesLine({ ...next, stage }) && { line: null }), ...(leavesFits(next, stage, current, own) && { fits: null }) }).filter(([field, value]) => !isDeepStrictEqual(order[field as keyof WorkOrder], value)))
    if (!Object.keys(patch).length) {
      if (written) await store.put(tx, accountId, 'workAttempts', written.id, written)
      return order
    }
    if ('stage' in patch || 'blockedBy' in patch) await look(platform, tx, accountId)
    if (attempt && startsToWait(order.stage, stage, own)) await askForPairs(platform, tx, accountId, attempt)
    return (await store.patch(tx, accountId, 'workOrders', order.id, { ...patch, updatedAt: platform.clock.now().toISOString() }, written ? [{ collection: 'workAttempts', id: written.id, data: written }] : [])).data as WorkOrder
  }

  const lock = async (tx: Tx, accountId: AccountId, id: string): Promise<WorkOrder> => {
    await store.lock(tx, accountId)
    return (await store.require(accountId, 'workOrders', id, tx)).data as WorkOrder
  }

  return { read, save, settle, lock }
}

export function createOrders({ revisions, ...stores }: Stores & { revisions: Pick<Revisions, 'several'> }): Orders {
  const { platform, store, look = askToLook } = stores
  const { read, save, settle, lock } = createFacts(stores)

  return {
    lock,

    async startAttempt(tx, accountId, id, { moves = false, resolve = false } = {}) {
      const order = await lock(tx, accountId, id)
      if (resolve) {
        const delivery = await read(tx, accountId, 'workDeliveries', order.latestDelivery)
        const pull = delivery?.pullRequest
        if (order.stage !== 'delivered' || delivery?.state !== 'delivered' || pull?.state !== 'open' || pull.lost || pull.merge !== 'conflicts') throw new HttpError(409, 'pull_request_changed', 'This pull request changed. Check GitHub before resolving conflicts.')
      } else if (!moves || GATE[order.stage] !== 'building') allow(order, START)
      if (order.archivedAt) throw new HttpError(409, 'work_order_archived', `${order.key} is archived. Restore it before you build it.`)
      if (!(await store.hasProject(tx, accountId, order.project))) throw new HttpError(409, 'project_deleted', 'This project was deleted, so nothing can be built in it.')
      if (!order.ready) throw new HttpError(409, 'work_order_draft', `Mark ${order.key} ready before you build it.`)
      const ready = readyOf(order)
      const texts = await revisions.several(accountId, [ready.pins.blueprint, ...ready.pins.requirements], tx)
      const pinned = (pin: SpecPin): SpecRevisionContent => {
        const key = revisionId(pin.id, pin.revision)
        const found = texts.get(key)
        if (!found) throw new Error(`The pinned revision ${key} is missing.`)
        if (found.project !== order.project) throw notFound()
        return found
      }
      const blueprint = pinned(ready.pins.blueprint)
      const requirements = ready.pins.requirements.map(pinned)
      return { ...ready, order, n: order.attempts + 1, blueprint, requirements }
    },

    async record(tx, accountId, fact) {
      if ('attempt' in fact) {
        const { attempt } = fact
        const order = await lock(tx, accountId, attempt.order)
        const before = await read(tx, accountId, 'workAttempts', attempt.id)
        const next = before ? { ...attempt, ...inputsOf(before), review: before.review ?? attempt.review } : attempt
        if (attempt.id === order.latestAttempt && next.onto?.resolve && next.reason === 'no_conflicts') {
          const delivery = await read(tx, accountId, 'workDeliveries', order.latestDelivery)
          if (delivery?.pullRequest?.number === next.onto.number) {
            if (delivery.state === 'delivered') return settle(tx, accountId, order, { acceptedAttempt: delivery.attempt }, next)
            const earlier = await stores.records.list(accountId, 'workDeliveries', { tx, fields: ['order', 'state', 'pullRequest', 'attempt', 'n'] })
            let last: { id: string; attempt: string; n: number } | undefined
            for (const { data, id, deleted } of earlier) {
              if (deleted || data?.order !== order.id || data.state !== 'delivered' || data.pullRequest?.number !== next.onto.number) continue
              if (!last || data.n > last.n) last = { id, attempt: data.attempt, n: data.n }
            }
            if (last) return settle(tx, accountId, order, { acceptedAttempt: last.attempt, latestDelivery: last.id }, next)
          }
        }
        return settle(tx, accountId, order, attempt.n > order.attempts ? { attempts: attempt.n, latestAttempt: attempt.id, acceptedAttempt: null, ...(order.lineEnded && { lineEnded: null }) } : {}, isDeepStrictEqual(before, stored(next)) ? null : next)
      }
      if ('review' in fact) {
        const { review } = fact
        const order = await lock(tx, accountId, review.order)
        const attempt = await read(tx, accountId, 'workAttempts', review.attempt)
        if (!attempt || attempt.order !== order.id) throw new Error(`The review ${review.id} names an attempt that isn't in ${order.id}.`)
        if (await read(tx, accountId, 'workReviews', review.id)) return order
        await save(tx, accountId, 'workReviews', review.id, review)
        await save(tx, accountId, 'workAttempts', review.attempt, { ...attempt, review: review.id })
        return settle(tx, accountId, order, { acceptedAttempt: review.decision === 'accepted' ? review.attempt : null })
      }
      const { delivery } = fact
      const order = await lock(tx, accountId, delivery.order)
      const last = await read(tx, accountId, 'workDeliveries', order.latestDelivery ?? null)
      const before = delivery.id === last?.id ? last : await read(tx, accountId, 'workDeliveries', delivery.id)
      await save(tx, accountId, 'workDeliveries', delivery.id, delivery)
      await look(platform, tx, accountId)
      await askToCompare(stores, tx, accountId, before, delivery)
      return settle(tx, accountId, order, !last || delivery.n > last.n ? { latestDelivery: delivery.id } : {})
    },

    async line(tx, accountId, id, line, ended) {
      const order = await lock(tx, accountId, id)
      return order.line || line || ended ? settle(tx, accountId, order, { line, ...((ended || order.lineEnded) && { lineEnded: ended ?? null }) }) : order
    },
  }
}

const inputsOf = (attempt: DataOf<'workAttempts'>) => ({
  order: attempt.order,
  project: attempt.project,
  n: attempt.n,
  session: attempt.session,
  title: attempt.title,
  outOfScope: attempt.outOfScope,
  criteria: attempt.criteria,
  pins: attempt.pins,
  target: attempt.target,
  repository: attempt.repository,
  feedback: attempt.feedback,
  ...(attempt.answers && { answers: attempt.answers }),
  ...(attempt.startedBefore && { startedBefore: attempt.startedBefore }),
  checks: attempt.checks,
  ...(attempt.onto && { onto: attempt.onto }),
  startedAt: attempt.startedAt,
})

const MAX_PINS_REQUEST = 1_000_000
const repository = z.string().trim().min(1).max(300)

const createBody = z.object({
  requestId,
  issueRun: recordId.optional(),
  project: recordId,
  blueprint: recordId.nullish(),
  title,
  body: body.optional(),
  outOfScope: longText.optional(),
  criteria: criteria.optional(),
  repository: repository.nullish(),
  target: z.object({ machine: recordId, account: recordId, model: z.string().max(100).nullable() }).nullish(),
  priority: priority.optional(),
  assignee: recordId.nullish(),
  phase: recordId.nullish(),
  labels: labels.optional(),
  type: z.enum(['build', 'fix', 'requirements', 'blueprint', 'other']).optional(),
  blockedBy: links.optional(),
  from: z.object({ attempt: recordId, finding: z.number().int().min(0) }).optional(),
  ...place,
})

const LIVE: ReadonlySet<RunState> = new Set(['queued', 'running', 'waiting_input'])

const actionBody = z.object({ requestId })
const linksBody = z.object({ requestId, parent: recordId.nullable().optional(), blockedBy: links.optional() })
const pinsBody = z.object({ requestId, blueprint: recordId.optional(), revision: z.number().int().min(1), criteria: criteria.optional() })

const approvedPins = ({ id, data: { key, approved } }: Draft<'blueprints'>, at: string): WorkPins => {
  if (!approved) throw new HttpError(422, 'blueprint_not_approved', `Approve ${key} before you make a work order from it.`)
  return { blueprint: { id, revision: approved.revision }, requirements: approved.requirements, at }
}

async function pinsOf({ store, platform }: Pick<Factory, 'store' | 'platform'>, tx: Tx, accountId: AccountId, project: string, id: string): Promise<WorkPins> {
  const blueprint = await store.read(accountId, 'blueprints', id, tx)
  if (!blueprint || blueprint.data.project !== project) throw new HttpError(422, 'blueprint_not_found', 'The blueprint is not in this project. Choose another one.')
  if (blueprint.data.archivedAt) throw new HttpError(422, 'blueprint_archived', `${blueprint.data.key} is archived. Choose another blueprint.`)
  return approvedPins(blueprint, platform.clock.now().toISOString())
}

async function requireFinding({ store }: Pick<Factory, 'store'>, tx: Tx, accountId: AccountId, { attempt, finding }: OrderSource): Promise<void> {
  const found = await store.read(accountId, 'workAttempts', attempt, tx)
  if (!found?.data.said?.alsoFound[finding]) throw new HttpError(422, 'finding_not_found', 'What the agent found isn’t there any more. Make the work order without it.')
}

type NewWorkOrder = Omit<z.infer<typeof createBody>, 'requestId' | 'issueRun'> & { githubIssue?: NonNullable<WorkOrder['githubIssue']>; tests?: KnownCases | undefined }

export async function createWorkOrderIn(factory: Pick<Factory, 'store' | 'platform'>, tx: Tx, accountId: AccountId, { tests, blueprint, body: text, outOfScope, criteria: listed, repository: chosen, target, ...planning }: NewWorkOrder): Promise<WorkOrder> {
  await requireLinked(factory, tx, accountId, planning.project, [...(planning.parent ? [planning.parent] : []), ...(planning.blockedBy ?? [])])
  if (planning.from) await requireFinding(factory, tx, accountId, planning.from)
  const pins = blueprint ? await pinsOf(factory, tx, accountId, planning.project, blueprint) : null
  await waitedFor(tx, accountId, factory.platform.clock.now(), planning.blockedBy ?? [])
  const { data } = await factory.store.create(tx, accountId, 'workOrder', {
    ...planning, body: text ?? [], outOfScope: outOfScope ?? '', criteria: listed ?? [], ready: false,
    repository: chosen ?? null, target: target ?? null, pins, stage: 'draft', attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null, ...(tests && { tests }),
  })
  return data as WorkOrder
}

type OrderLinks = { parent?: string | null | undefined; blockedBy?: readonly string[] | undefined }

async function requireLinked({ store }: Pick<Factory, 'store'>, tx: Tx, accountId: AccountId, project: string, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    const one = await store.read(accountId, 'workOrders', id, tx)
    if (!one || one.data.project !== project) throw new HttpError(422, 'link_not_found', 'That work order is not in this project. Choose another one.')
  }
}

async function reaches({ store }: Pick<Factory, 'store'>, tx: Tx, accountId: AccountId, from: readonly string[], to: string, next: (one: WorkOrder) => readonly string[]): Promise<boolean> {
  const seen = new Set<string>()
  const waiting = [...from]
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (id === to) return true
    if (seen.has(id)) continue
    seen.add(id)
    const one = await store.read(accountId, 'workOrders', id, tx)
    if (one) waiting.push(...next(one.data as WorkOrder))
  }
  return false
}

export async function linkOrder(factory: Factory, tx: Tx, accountId: AccountId, id: string, { parent, blockedBy }: OrderLinks): Promise<WorkOrder> {
  const { lock, settle } = createFacts(factory)
  const order = await lock(tx, accountId, id)
  const added = (blockedBy ?? []).filter(one => !order.blockedBy?.includes(one))
  await requireLinked(factory, tx, accountId, order.project, [...(parent && parent !== order.parent ? [parent] : []), ...added])
  if (parent && await reaches(factory, tx, accountId, [parent], id, one => one.parent ? [one.parent] : [])) throw new HttpError(422, 'parent_loop', parent === id ? `${order.key} can’t be its own parent.` : `That work order already sits under ${order.key}. Choose another parent.`)
  if (await reaches(factory, tx, accountId, added, id, one => one.blockedBy ?? [])) throw new HttpError(422, 'blocker_loop', added.includes(id) ? `${order.key} can’t block itself.` : `That work order already waits for ${order.key}, so both would wait forever. Choose another one.`)
  await waitedFor(tx, accountId, factory.platform.clock.now(), added)
  return settle(tx, accountId, order, { ...(parent !== undefined && { parent }), ...(blockedBy && { blockedBy: [...new Set(blockedBy)] }) })
}

export function createWorkOrders(factory: Factory): Lane {
  const { requireReader, platform, records, store } = factory
  const { read, lock, settle } = createFacts(factory)
  const now = () => platform.clock.now().toISOString()

  const stopWork = async (reader: Reader, order: WorkOrder): Promise<void> => {
    const accountId = reader.workspace
    const still = (tx: Tx) => requireFactory(records, tx, reader, [order.project])
    const attempt = await store.forAction(reader, recordScope('workOrders', order.id), tx => read(tx, accountId, 'workAttempts', order.latestAttempt))
    const run = attempt && (LIVE.has(attempt.state) || isOnTheMove(attempt)) ? parseId('run', attempt.run) : null
    if (run) await factory.runs.stop(accountId, run, { still })
    await stopDelivery(factory, accountId, order.id, still)
    await stopPresses(factory, accountId, order.id, still)
  }

  const ACTIONS: Record<'ready' | 'draft' | 'cancel' | 'reopen', (order: WorkOrder) => Partial<WorkOrder>> = {
    ready(order) {
      if (order.canceledAt) allow(order, { canceled })
      readyOf(order)
      return { ready: true }
    },
    draft(order) {
      if (order.canceledAt) allow(order, { canceled })
      if (order.attempts) throw new HttpError(409, 'work_order_started', `${order.key} was already built once, so it can’t go back to draft.`)
      return { ready: false }
    },
    cancel(order) {
      if (order.canceledAt) return {}
      allow(order, CANCEL)
      return { canceledAt: now() }
    },
    reopen: () => ({ canceledAt: null }),
  }

  return {
    routes(app) {
      app.post('/factory/work-orders', oneRecord, async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const { requestId: request, issueRun, ...input } = createBody.parse(await c.req.json())
        const receipt = await store.onceFor(reader, { projects: [input.project], records: [['blueprints', input.blueprint || null], ['workOrders', input.parent], ['workAttempts', input.from?.attempt], ...(input.blockedBy ?? []).map(id => ['workOrders', id] as const)] }, `work-order:${records.replayKey(reader, request)}`, async tx => {
          if (!issueRun) return createWorkOrderIn(factory, tx, accountId, input)
          const snapshot = await issueResult(factory, accountId, reader.person, issueRun, tx)
          if (!snapshot || !('issue' in snapshot)) throw new HttpError(422, 'issue_required', 'Choose an issue first.')
          const made = await createWorkOrderIn(factory, tx, accountId, { ...input, githubIssue: snapshot.issue })
          return { id: made.id, issueRun }
        })
        if (('issueRun' in receipt ? receipt.issueRun : undefined) !== issueRun) throw new HttpError(409, 'issue_changed', 'This request was already used for a different issue.')
        const workOrder = 'issueRun' in receipt
          ? await store.forAction(reader, recordScope('workOrders', receipt.id), async tx => (await store.require(accountId, 'workOrders', receipt.id, tx)).data)
          : receipt
        return c.json({ workOrder })
      })

      app.post('/factory/work-orders/:id/links', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const { requestId: request, parent, blockedBy } = linksBody.parse(await c.req.json())
        const workOrder = await store.onceFor(reader, { records: [['workOrders', id], ['workOrders', parent], ...(blockedBy ?? []).map(blocker => ['workOrders', blocker] as const)] }, `links:${id}:${records.replayKey(reader, request)}`, tx => linkOrder(factory, tx, accountId, id, { parent, blockedBy }))
        return c.json({ workOrder })
      })

      app.post('/factory/work-orders/:id/pins', takesUpTo(MAX_PINS_REQUEST), async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const input = pinsBody.parse(await c.req.json())
        const workOrder = await store.onceFor(reader, { records: [['workOrders', id], ['blueprints', input.blueprint]] }, `pins:${id}:${records.replayKey(reader, input.requestId)}`, async tx => {
          const order = await lock(tx, accountId, id)
          allow(order, MOVE)
          const source = input.blueprint ?? order.pins?.blueprint.id
          if (!source) throw new HttpError(422, 'pins_required', `${order.key} has no blueprint yet. Pick an approved one first.`)
          if (source !== order.pins?.blueprint.id && order.attempts) throw new HttpError(409, 'work_order_started', `${order.key} was already built from its blueprint. Make a new work order for another one.`)
          const pins = await pinsOf(factory, tx, accountId, order.project, source)
          if (pins.blueprint.revision !== input.revision) throw new HttpError(409, 'revision_changed', `Revision ${pins.blueprint.revision} was approved meanwhile. Read what changed, then try again.`)
          if (order.pins && source === order.pins.blueprint.id && pins.blueprint.revision === order.pins.blueprint.revision) return order
          return settle(tx, accountId, order, { pins, ...(input.criteria && { criteria: input.criteria }) })
        })
        return c.json({ workOrder })
      })

      for (const [action, change] of Object.entries(ACTIONS)) {
        app.post(`/factory/work-orders/:id/${action}`, async c => {
          const reader = await requireReader(c)
          const accountId = reader.workspace
          const id = idIn(c)
          const { requestId: request } = actionBody.parse(await c.req.json())
          const workOrder = await store.onceFor(reader, recordScope('workOrders', id), `${action}:${id}:${records.replayKey(reader, request)}`, async tx => {
            const order = await lock(tx, accountId, id)
            return settle(tx, accountId, order, change(order))
          })
          if (action === 'cancel') await stopWork(reader, workOrder)
          return c.json({ workOrder })
        })
      }
    },
  }
}
