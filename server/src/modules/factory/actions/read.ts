import { attemptFor } from '../attempts.ts'
import type { ReviewGap, WorkAttempt, WorkCheck, WorkDelivery, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import { HttpError, type AccountId, type Tx } from '../../../platform/index.ts'
import type { Reader } from '../../workspace/index.ts'
import { recordScope } from '../access.ts'
import type { Caller } from '../actor.ts'
import { chatsWithSteps, tellsSteps } from '../caseWords.ts'
import type { Factory } from '../context.ts'
import { factIn } from '../feedback.ts'
import { checksOf, gapsOf } from '../gaps.ts'
import { lineText, unmergedOf, waitsText } from '../line.ts'
import { contentMark } from '../mark.ts'
import { ORIGIN_FIELDS, othersWords } from '../origins.ts'
import { readTogether } from '../pressReads.ts'
import { gapWords } from '../pullRequest.ts'
import { requireReadable } from '../readable.ts'
import { markOf } from '../revisions.ts'
import { blueprintApproval, blueprintWords, requirementWords } from '../specWords.ts'
import type { Draft } from '../store.ts'
import { accessIn, createSwitch, requireOn, type Access } from '../switch.ts'

const COLLECTIONS = { requirement: 'requirements', blueprint: 'blueprints', work_order: 'workOrders', attempt: 'workAttempts', review: 'workReviews', delivery: 'workDeliveries' } as const

type Kind = keyof typeof COLLECTIONS

type Row = { id: string; rev: number; data: Readonly<Record<string, unknown>> }

type Listed = { id: string; rev: number; key: string; title: string; status: string; also: string[]; project: string; assignee: string | null; isArchived: boolean; outside: boolean }

type Spec<C extends 'requirements' | 'blueprints'> = Draft<C> & { words: string; mark: string; textMark: string; outside: boolean }

type AttemptRead = {
  attempt: WorkAttempt
  rev: number
  order: string
  results: string
  hasSteps: boolean
  own: ReadonlySet<string>
  checks: WorkCheck[]
  gaps: { gap: ReviewGap; words: string }[]
  verdicts: WorkReview['criteria']
  isJudgedByAgent: boolean
  question: string | null
}

type ApprovalRead = { revision: number | null; texts: { kind: 'blueprint' | 'requirement'; id: string; key: string | null; mark: string; textMark: string }[] }

export type ReadActions = {
  access(tx: Tx, caller: Reader): Promise<Access>
  list(tx: Tx, caller: Caller, kind: Kind, ids?: readonly string[]): Promise<Listed[]>
  idOf(tx: Tx, caller: Reader, kind: Kind, name: string): Promise<string | null>
  idsOf(tx: Tx, caller: Caller, kind: Exclude<Kind, 'attempt'>, names: readonly string[]): Promise<(string | null)[]>
  requirement(tx: Tx, caller: Caller, id: string): Promise<Spec<'requirements'> | null>
  blueprint(tx: Tx, caller: Caller, id: string): Promise<Spec<'blueprints'> | null>
  approval(tx: Tx, caller: Caller, blueprint: string): Promise<ApprovalRead | null>
  workOrder(tx: Tx, caller: Reader, id: string): Promise<{ order: WorkOrder; rev: number } | null>
  orderDetails(tx: Tx, caller: Caller, id: string, openOf: (orders: readonly string[]) => Promise<ReadonlySet<string>>): Promise<{ order: WorkOrder; rev: number; mark: string; textMark: string; cannotStart: string | null; inLine: string | null; hasSteps: boolean; outside: boolean } | null>
  textMark(tx: Tx, caller: Caller, kind: 'requirement' | 'blueprint' | 'work_order', id: string): Promise<string | null>
  attempt(tx: Tx, caller: Caller, id: string): Promise<AttemptRead | null>
  review(tx: Tx, caller: Caller, id: string): Promise<{ review: WorkReview; rev: number; attempt: Pick<WorkAttempt, 'id' | 'n' | 'title' | 'criteria'>; order: string; gaps: AttemptRead['gaps']; hasSteps: boolean; own: ReadonlySet<string> } | null>
  delivery(tx: Tx, caller: Caller, id: string): Promise<{ delivery: WorkDelivery; rev: number; order: string } | null>
  chatsWithSteps(tx: Tx, caller: Caller, sessions: readonly string[]): Promise<ReadonlySet<string>>
}

const ATTEMPT = /^(.+):(\d+)$/
const CLOSED_BLOCKER = 'a work order that is gone or not open to this connection'

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

const listed = ({ id, rev, data }: Row, status: string, outside: boolean, also: string[] = []): Listed => ({
  id, rev, key: textOf(data['key']), title: textOf(data['title']), status, also, project: textOf(data['project']), assignee: textOf(data['assignee']) || null, isArchived: !!data['archivedAt'], outside,
})

const toldGap = (gap: ReviewGap): AttemptRead['gaps'][number] => ({ gap, words: gapWords(gap) })

const textMarkOf = (data: object): string => {
  const { outOfScope, repository, pins } = data as Partial<WorkOrder>
  return contentMark([markOf(data), outOfScope ?? '', repository ?? '', pins ?? null])
}

const textOn = (kind: 'blueprint' | 'requirement', id: string, data: object, key: unknown): ApprovalRead['texts'][number] => ({ kind, id, key: textOf(key) || null, mark: markOf(data), textMark: textMarkOf(data) })

const dataOf = ({ data }: Row) => data as unknown as Draft<'blueprints'>['data']

export function createReadActions(factory: Factory): ReadActions {
  const { records, store, runs, revisions, buildGate } = factory
  const off = createSwitch(records)

  const rowsOf = async (tx: Tx, accountId: AccountId, kind: Kind, fields: readonly string[], ids?: readonly string[]): Promise<Row[]> =>
    (await records.list<string>(accountId, COLLECTIONS[kind], { tx, fields, ...(ids && { ids }) })).flatMap(({ id, rev, data, deleted }) => (data && !deleted ? [{ id, rev, data }] : []))

  async function requirementMarks(tx: Tx, accountId: AccountId, blueprints: readonly Draft<'blueprints'>['data'][]): Promise<ReadonlyMap<string, string>> {
    const ids = [...new Set(blueprints.flatMap(({ requirements }) => (Array.isArray(requirements) ? requirements : [])))]
    return new Map(ids.length ? (await rowsOf(tx, accountId, 'requirement', ['title', 'body', 'criteria'], ids)).map(({ id, data }) => [id, markOf(data)]) : [])
  }

  async function textsFor(tx: Tx, accountId: AccountId, blueprints: readonly Draft<'blueprints'>['data'][]) {
    const kept = new Map<string, string>()
    for (const project of new Set(blueprints.flatMap(({ approved, project: place }) => (approved ? [place] : [])))) for (const [id, mark] of await revisions.marks(tx, accountId, project)) kept.set(id, mark)
    return { requirements: await requirementMarks(tx, accountId, blueprints), revisions: kept }
  }

  async function specsOf(tx: Tx, accountId: AccountId, kind: 'requirement' | 'blueprint', ids?: readonly string[]): Promise<Listed[]> {
    const rows = await rowsOf(tx, accountId, kind, ['key', 'title', 'body', 'criteria', 'project', 'archivedAt', 'revision', 'revisionMark', 'approved', 'requirements', ...ORIGIN_FIELDS], ids)
    const isOthers = await othersWords(records, tx, accountId)
    if (kind === 'requirement') return rows.map(row => listed(row, requirementWords(row.data), isOthers(row.id, row.data)))
    const texts = await textsFor(tx, accountId, rows.map(dataOf))
    return rows.map(row => listed(row, blueprintWords(row.id, dataOf(row), texts), isOthers(row.id, row.data), [blueprintApproval(row.id, dataOf(row), texts).state]))
  }

  async function ordersOf(tx: Tx, accountId: AccountId, ids?: readonly string[]): Promise<Listed[]> {
    const isOthers = await othersWords(records, tx, accountId)
    return (await rowsOf(tx, accountId, 'work_order', ['key', 'title', 'stage', 'project', 'assignee', 'archivedAt', ...ORIGIN_FIELDS], ids)).map(row => listed(row, textOf(row.data['stage']), isOthers(row.id, row.data)))
  }

  async function builtOf(tx: Tx, accountId: AccountId, kind: 'attempt' | 'review' | 'delivery', ids?: readonly string[]): Promise<Listed[]> {
    const rows = await rowsOf(tx, accountId, kind, ['order', 'attempt', 'n', 'state', 'decision', 'title', 'pullRequest'], ids)
    const orders = new Map((await ordersOf(tx, accountId, [...new Set(rows.map(({ data }) => textOf(data['order'])))])).map(order => [order.id, order]))
    return rows.flatMap(({ id, rev, data }) => {
      const order = orders.get(textOf(data['order']))
      if (!order) return []
      const { url } = (data['pullRequest'] ?? {}) as Partial<NonNullable<WorkDelivery['pullRequest']>>
      const status = textOf(data[kind === 'review' ? 'decision' : 'state'])
      const title = textOf(data['title']) || order.title
      return [{ ...order, id, rev, key: kind === 'attempt' ? `${order.key}:${Number(data['n'])}` : id, title, outside: order.outside || title !== order.title, status, also: [order.key, ...(url ? [url] : [])] }]
    })
  }

  const keyOf = async (tx: Tx, accountId: AccountId, order: string): Promise<string> => (await store.read(accountId, 'workOrders', order, tx))?.data.key ?? order

  const revOf = async (tx: Tx, accountId: AccountId, kind: Kind, id: string): Promise<number> => (await records.get<string>(accountId, COLLECTIONS[kind], id, { tx }))?.rev ?? 0

  async function cannotStart(tx: Tx, accountId: AccountId, id: string, openOf: Parameters<ReadActions['orderDetails']>[3]): Promise<string | null> {
    try {
      const { orders, records: once, store: inside } = await readTogether(factory, tx, accountId, [id])
      const { order } = await orders.startAttempt(tx, accountId, id)
      await requireOn(buildGate, tx, accountId)
      const unmerged = await unmergedOf({ records: once, store: inside }, tx, accountId, order)
      const open = await openOf(unmerged.map(one => one.id))
      return unmerged.length ? waitsText(order.key, unmerged.map(one => (open.has(one.id) ? one : { ...one, key: null, ended: false })), CLOSED_BLOCKER) : null
    } catch (error) {
      if (error instanceof HttpError) return error.message
      throw error
    }
  }

  async function readOwn<C extends 'requirements' | 'blueprints' | 'workOrders'>(tx: Tx, accountId: AccountId, collection: C, id: string): Promise<(Draft<C> & { mark: string; textMark: string; outside: boolean }) | null> {
    const found = await store.read(accountId, collection, id, tx)
    if (!found) return null
    requireReadable({ ...found.data })
    return { ...found, mark: markOf(found.data), textMark: textMarkOf(found.data), outside: (await othersWords(records, tx, accountId))(id, { ...found.data }) }
  }

  async function behind(tx: Tx, accountId: AccountId, id: string): Promise<{ order: string; hasSteps: boolean; own: ReadonlySet<string> }> {
    const order = (await store.read(accountId, 'workOrders', id, tx))?.data
    if (!order) return { order: id, hasSteps: false, own: new Set() }
    const isOthers = (await othersWords(records, tx, accountId))(id, { ...order })
    return { order: order.key, hasSteps: tellsSteps(order), own: new Set(isOthers ? [] : [order.title, ...(Array.isArray(order.criteria) ? order.criteria.map(({ text }) => text) : [])]) }
  }

  async function idsOf(tx: Tx, accountId: AccountId, kind: Exclude<Kind, 'attempt'>, names: readonly string[]): Promise<(string | null)[]> {
    const isKeyed = kind !== 'review' && kind !== 'delivery'
    const rows = names.length ? await rowsOf(tx, accountId, kind, ['key'], isKeyed ? undefined : names) : []
    const ids = new Set(rows.map(({ id }) => id))
    const keys = new Map(isKeyed ? rows.toReversed().map(({ id, data }) => [data['key'], id] as const) : [])
    return names.map(name => (ids.has(name) ? name : keys.get(name.trim().toUpperCase()) ?? null))
  }

  const isOpen = async (tx: Tx, caller: Reader, kind: Exclude<Kind, 'attempt'>, id: string): Promise<boolean> => {
    try {
      const isPart = kind === 'review' || kind === 'delivery'
      const order = isPart && textOf((await rowsOf(tx, caller.workspace, kind, ['order'], [id]))[0]?.data['order'])
      if (isPart && !order) return false
      await store.requireOpen(tx, caller, order ? recordScope(COLLECTIONS.work_order, order) : recordScope(COLLECTIONS[kind], id))
      return true
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return false
      throw error
    }
  }

  const whenOn = <Asked extends unknown[], Told>(read: (tx: Tx, accountId: AccountId, ...asked: Asked) => Promise<Told>) => async (tx: Tx, { workspace }: Caller, ...asked: Asked): Promise<Told> => {
    await requireOn(off, tx, workspace)
    return read(tx, workspace, ...asked)
  }

  return {
    access: (tx, { workspace }) => accessIn(factory, tx, workspace),

    list: whenOn(async (tx, accountId, kind: Kind, ids?: readonly string[]) => {
      if (kind === 'requirement' || kind === 'blueprint') return specsOf(tx, accountId, kind, ids)
      return kind === 'work_order' ? ordersOf(tx, accountId, ids) : builtOf(tx, accountId, kind, ids)
    }),

    async idOf(tx, caller, kind, name) {
      await requireOn(off, tx, caller.workspace)
      const [, order = '', n] = (kind === 'attempt' && ATTEMPT.exec(name)) || []
      const own = kind === 'attempt' ? 'work_order' : kind
      const [id] = await idsOf(tx, caller.workspace, own, [kind === 'attempt' ? order : name])
      if (!id || !await isOpen(tx, caller, own, id)) return null
      return kind === 'attempt' ? `${id}:${Number(n)}` : id
    },

    idsOf: whenOn(idsOf),

    requirement: whenOn(async (tx, accountId, id: string) => {
      const found = await readOwn(tx, accountId, 'requirements', id)
      return found && { ...found, words: requirementWords(found.data) }
    }),

    blueprint: whenOn(async (tx, accountId, id: string) => {
      const found = await readOwn(tx, accountId, 'blueprints', id)
      return found && { ...found, words: blueprintWords(id, found.data, await textsFor(tx, accountId, [found.data])) }
    }),

    approval: whenOn(async (tx, accountId, id: string) => {
      const found = await store.read(accountId, 'blueprints', id, tx)
      if (!found) return null
      const { requirements, approved } = found.data
      const ids = Array.isArray(requirements) ? [...new Set(requirements)] : []
      const rows = new Map(ids.length ? (await rowsOf(tx, accountId, 'requirement', ['key', 'title', 'body', 'criteria'], ids)).map(row => [row.id, row]) : [])
      return { revision: approved?.revision ?? null, texts: [textOn('blueprint', id, found.data, found.data.key), ...ids.map(one => textOn('requirement', one, rows.get(one)?.data ?? {}, rows.get(one)?.data['key']))] }
    }),

    async workOrder(tx, caller, id) {
      await requireOn(off, tx, caller.workspace)
      const found = await isOpen(tx, caller, 'work_order', id) && await store.read(caller.workspace, 'workOrders', id, tx)
      return found ? { order: { ...found.data, id }, rev: found.rev } : null
    },

    orderDetails: whenOn(async (tx, accountId, id: string, openOf: Parameters<ReadActions['orderDetails']>[3]) => {
      const found = await readOwn(tx, accountId, 'workOrders', id)
      if (!found) return null
      const reason = found.data.line?.why ?? found.data.lineEnded
      const blocked = await cannotStart(tx, accountId, id, openOf)
      return { order: { ...found.data, id }, rev: found.rev, mark: found.mark, textMark: found.textMark, outside: found.outside, hasSteps: tellsSteps(found.data), cannotStart: blocked, inLine: reason ? lineText(reason, blocked) : null }
    }),

    textMark: whenOn(async (tx, accountId, kind: 'requirement' | 'blueprint' | 'work_order', id: string) => {
      const found = await store.read(accountId, COLLECTIONS[kind], id, tx)
      return found && textMarkOf(found.data)
    }),

    async attempt(tx, caller, id) {
      const accountId = caller.workspace
      await requireOn(off, tx, accountId)
      const found = await factIn(records, tx, accountId, 'workAttempts', id)
      if (!found) return null
      const attempt = await attemptFor(runs, tx, caller, found)
      const review = attempt.review ? await factIn(records, tx, accountId, 'workReviews', attempt.review) : null
      const verdicts = review?.criteria ?? []
      const run = attempt.state === 'waiting_input' ? await runs.buildOf(tx, accountId, { order: attempt.order, attempt: attempt.n }) : null
      return {
        attempt, verdicts, isJudgedByAgent: !!review?.agent, rev: await revOf(tx, accountId, 'attempt', id), ...await behind(tx, accountId, attempt.order), results: contentMark([attempt.state, attempt.title, attempt.outOfScope, attempt.evidence, attempt.criteria, attempt.review, review?.note, verdicts]), checks: checksOf(attempt),
        gaps: gapsOf(attempt, verdicts, true).map(toldGap), question: run?.question ?? null,
      }
    },

    review: whenOn(async (tx, accountId, id: string) => {
      const review = await factIn(records, tx, accountId, 'workReviews', id)
      const attempt = review && await factIn(records, tx, accountId, 'workAttempts', review.attempt)
      return attempt && { review, attempt, rev: await revOf(tx, accountId, 'review', id), ...await behind(tx, accountId, review.order), gaps: review.unproved.map(toldGap) }
    }),

    delivery: whenOn(async (tx, accountId, id: string) => {
      const found = await records.get(accountId, 'workDeliveries', id, { tx })
      return found?.data && !found.deleted ? { delivery: { ...found.data, id }, rev: found.rev, order: await keyOf(tx, accountId, found.data.order) } : null
    }),

    chatsWithSteps: (tx, { workspace }, sessions) => chatsWithSteps(records, tx, workspace, sessions),
  }
}
