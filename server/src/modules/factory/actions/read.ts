import type { ReviewGap, WorkAttempt, WorkCheck, WorkDelivery, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import { HttpError, type AccountId, type Tx } from '../../../platform/index.ts'
import type { Caller } from '../actor.ts'
import { casesKnownTo } from '../caseWords.ts'
import type { Factory } from '../context.ts'
import { factIn } from '../feedback.ts'
import { checksOf, gapsOf } from '../gaps.ts'
import { unmergedOf, waitsText } from '../line.ts'
import { readTogether } from '../pressReads.ts'
import { gapWords } from '../pullRequest.ts'
import { markOf } from '../revisions.ts'
import { blueprintApproval, blueprintWords, requirementWords } from '../specWords.ts'
import type { Draft } from '../store.ts'
import { accessIn, createSwitch, requireOn, type Access } from '../switch.ts'

const COLLECTIONS = { requirement: 'requirements', blueprint: 'blueprints', work_order: 'workOrders', attempt: 'workAttempts', review: 'workReviews', delivery: 'workDeliveries' } as const

type Kind = keyof typeof COLLECTIONS

type Row = { id: string; rev: number; data: Readonly<Record<string, unknown>> }

type Listed = { id: string; rev: number; key: string; title: string; status: string; also: string[]; project: string; assignee: string | null; isArchived: boolean }

type Spec<C extends 'requirements' | 'blueprints'> = Draft<C> & { words: string; mark: string }

type AttemptRead = {
  attempt: WorkAttempt
  rev: number
  order: string
  checks: WorkCheck[]
  gaps: { gap: ReviewGap; words: string }[]
  verdicts: WorkReview['criteria']
  question: string | null
}

export type ReadActions = {
  access(tx: Tx, caller: Caller): Promise<Access>
  list(tx: Tx, caller: Caller, kind: Kind, ids?: readonly string[]): Promise<Listed[]>
  idOf(tx: Tx, caller: Caller, kind: Kind, name: string): Promise<string | null>
  requirement(tx: Tx, caller: Caller, id: string): Promise<Spec<'requirements'> | null>
  blueprint(tx: Tx, caller: Caller, id: string): Promise<Spec<'blueprints'> | null>
  workOrder(tx: Tx, caller: Caller, id: string): Promise<{ order: WorkOrder; rev: number; mark: string; cannotStart: string | null } | null>
  attempt(tx: Tx, caller: Caller, id: string): Promise<AttemptRead | null>
  review(tx: Tx, caller: Caller, id: string): Promise<{ review: WorkReview; rev: number; attempt: Pick<WorkAttempt, 'id' | 'n' | 'title' | 'criteria'>; order: string; gaps: string[] } | null>
  delivery(tx: Tx, caller: Caller, id: string): Promise<{ delivery: WorkDelivery; rev: number; order: string } | null>
  knowsCases(tx: Tx, caller: Caller, session: string): Promise<boolean>
}

const ATTEMPT = /^(.+):(\d+)$/

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

const listed = ({ id, rev, data }: Row, status: string, also: string[] = []): Listed => ({
  id, rev, key: textOf(data['key']), title: textOf(data['title']), status, also, project: textOf(data['project']), assignee: textOf(data['assignee']) || null, isArchived: !!data['archivedAt'],
})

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
    const rows = await rowsOf(tx, accountId, kind, ['key', 'title', 'body', 'criteria', 'project', 'archivedAt', 'revision', 'revisionMark', 'approved', 'requirements'], ids)
    if (kind === 'requirement') return rows.map(row => listed(row, requirementWords(row.data)))
    const texts = await textsFor(tx, accountId, rows.map(dataOf))
    return rows.map(row => listed(row, blueprintWords(row.id, dataOf(row), texts), [blueprintApproval(row.id, dataOf(row), texts).state]))
  }

  const ordersOf = async (tx: Tx, accountId: AccountId, ids?: readonly string[]): Promise<Listed[]> =>
    (await rowsOf(tx, accountId, 'work_order', ['key', 'title', 'stage', 'project', 'assignee', 'archivedAt'], ids)).map(row => listed(row, textOf(row.data['stage'])))

  async function builtOf(tx: Tx, accountId: AccountId, kind: 'attempt' | 'review' | 'delivery', ids?: readonly string[]): Promise<Listed[]> {
    const rows = await rowsOf(tx, accountId, kind, ['order', 'attempt', 'n', 'state', 'decision', 'title', 'pullRequest'], ids)
    const orders = new Map((await ordersOf(tx, accountId, [...new Set(rows.map(({ data }) => textOf(data['order'])))])).map(order => [order.id, order]))
    return rows.flatMap(({ id, rev, data }) => {
      const order = orders.get(textOf(data['order']))
      if (!order) return []
      const { url } = (data['pullRequest'] ?? {}) as Partial<NonNullable<WorkDelivery['pullRequest']>>
      const status = textOf(data[kind === 'review' ? 'decision' : 'state'])
      return [{ ...order, id, rev, key: kind === 'attempt' ? `${order.key}:${Number(data['n'])}` : id, title: textOf(data['title']) || order.title, status, also: [order.key, ...(url ? [url] : [])] }]
    })
  }

  const keyOf = async (tx: Tx, accountId: AccountId, order: string): Promise<string> => (await store.read(accountId, 'workOrders', order, tx))?.data.key ?? order

  const revOf = async (tx: Tx, accountId: AccountId, kind: Kind, id: string): Promise<number> => (await records.get<string>(accountId, COLLECTIONS[kind], id, { tx }))?.rev ?? 0

  async function cannotStart(tx: Tx, accountId: AccountId, id: string): Promise<string | null> {
    try {
      const { orders, records: once, store: inside } = await readTogether(factory, tx, accountId, [id])
      const { order } = await orders.startAttempt(tx, accountId, id)
      await requireOn(buildGate, tx, accountId)
      const unmerged = await unmergedOf({ records: once, store: inside }, tx, accountId, order)
      return unmerged.length ? waitsText(order.key, unmerged) : null
    } catch (error) {
      if (error instanceof HttpError) return error.message
      throw error
    }
  }

  async function idOf(tx: Tx, accountId: AccountId, kind: Kind, name: string): Promise<string | null> {
    if (kind === 'attempt') {
      const [, order = '', n] = ATTEMPT.exec(name) ?? []
      const id = await idOf(tx, accountId, 'work_order', order)
      return id && `${id}:${Number(n)}`
    }
    const key = name.trim().toUpperCase()
    const isKeyed = kind !== 'review' && kind !== 'delivery'
    const rows = await rowsOf(tx, accountId, kind, ['key'], isKeyed ? undefined : [name])
    return rows.find(({ id, data }) => id === name || (isKeyed && data['key'] === key))?.id ?? null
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

    idOf: whenOn(idOf),

    requirement: whenOn(async (tx, accountId, id: string) => {
      const found = await store.read(accountId, 'requirements', id, tx)
      return found && { ...found, words: requirementWords(found.data), mark: markOf(found.data) }
    }),

    blueprint: whenOn(async (tx, accountId, id: string) => {
      const found = await store.read(accountId, 'blueprints', id, tx)
      return found && { ...found, words: blueprintWords(id, found.data, await textsFor(tx, accountId, [found.data])), mark: markOf(found.data) }
    }),

    workOrder: whenOn(async (tx, accountId, id: string) => {
      const found = await store.read(accountId, 'workOrders', id, tx)
      return found && { order: { ...found.data, id }, rev: found.rev, mark: markOf(found.data), cannotStart: await cannotStart(tx, accountId, id) }
    }),

    attempt: whenOn(async (tx, accountId, id: string) => {
      const attempt = await factIn(records, tx, accountId, 'workAttempts', id)
      if (!attempt) return null
      const verdicts = (attempt.review && (await factIn(records, tx, accountId, 'workReviews', attempt.review))?.criteria) || []
      const run = attempt.state === 'waiting_input' ? await runs.buildOf(tx, accountId, { order: attempt.order, attempt: attempt.n }) : null
      return {
        attempt, verdicts, rev: await revOf(tx, accountId, 'attempt', id), order: await keyOf(tx, accountId, attempt.order), checks: checksOf(attempt),
        gaps: gapsOf(attempt, verdicts, true).map(gap => ({ gap, words: gapWords(gap) })), question: run?.question ?? null,
      }
    }),

    review: whenOn(async (tx, accountId, id: string) => {
      const review = await factIn(records, tx, accountId, 'workReviews', id)
      const attempt = review && await factIn(records, tx, accountId, 'workAttempts', review.attempt)
      return attempt && { review, attempt, rev: await revOf(tx, accountId, 'review', id), order: await keyOf(tx, accountId, review.order), gaps: review.unproved.map(gapWords) }
    }),

    delivery: whenOn(async (tx, accountId, id: string) => {
      const found = await records.get(accountId, 'workDeliveries', id, { tx })
      return found?.data && !found.deleted ? { delivery: { ...found.data, id }, rev: found.rev, order: await keyOf(tx, accountId, found.data.order) } : null
    }),

    async knowsCases(tx, { workspace }, session) {
      const suggested = (await records.list(workspace, 'factorySuggestions', { tx, fields: ['kind', 'session', 'made'] })).flatMap(({ id, data }) => (data?.session === session ? [{ ...data, id }] : []))
      return (await casesKnownTo(tx, workspace, session, suggested as Parameters<typeof casesKnownTo>[3])) !== null
    },
  }
}
