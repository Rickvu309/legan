import { z } from 'zod'
import { HttpError, ToolRefused, type Tx } from '../../../platform/index.ts'
import { fenced, lineOf } from '../kinds/facts.ts'
import { oneLine } from '../names.ts'
import { MISSING, requireRepository } from '../scope.ts'
import type { AgentTool, Call, JudgedActor, Outcome, ToolParts, WriteCall, WriteTool } from '../types.ts'

const input = { id: z.string().min(1).max(128).describe('The blueprint, such as BP-1.') }

const listed = new Intl.ListFormat('en', { type: 'conjunction' })

const heldBack = (key: string) => `${key} is linked to a requirement that is gone or not open to this connection, so nothing was approved. A person has to remove the link on its page first.`

const notRead = (keys: readonly string[]) =>
  `Nothing was approved, because this connection was not sent the whole text of ${listed.format(keys)} as it is now, in the last 24 hours. Read ${keys.length === 1 ? 'it' : 'each'} with read, and go on with from until there is no more. Then approve again. If read says that a part was left out or could not be opened, only a person can approve this blueprint, on its page.`

const attempt = z.string().min(1).max(128).describe('Attempt, e.g. WO-1:1.')
const reviewId = z.string().min(1).max(128)
const reviewInput = {
  id: attempt, after: reviewId.optional().describe('Latest review id of this same attempt. Omit if it has none.'),
  decision: z.enum(['accept', 'request_changes']),
  criteria: z.array(z.strictObject({ id: z.string().min(1).max(64), verdict: z.enum(['met', 'unmet', 'unclear']), reason: z.string().trim().min(1).max(2000) })).max(100),
  note: z.string().max(20000).optional(),
}
const deliverInput = { id: attempt, review: reviewId }
type Review = z.output<z.ZodObject<typeof reviewInput>>
type Delivery = z.output<z.ZodObject<typeof deliverInput>>

function afterReading(actor: JudgedActor, check: (tx: Tx) => Promise<void>, done: JudgedActor['done']): JudgedActor {
  return {
    ...actor, done,
    async still(tx, about) {
      await actor.still(tx, about)
      await check(tx)
    },
  }
}

export function decideTools({ platform: { db, config }, factory: { plan, read: reads, reviews }, served, records, identity }: Pick<ToolParts, 'platform' | 'factory' | 'served' | 'records' | 'identity'>): readonly AgentTool[] {
  async function textsOf(tx: Tx, { actor }: Pick<WriteCall, 'actor'>, id: string) {
    const found = await reads.approval(tx, actor, id)
    if (!found) throw new ToolRefused(MISSING)
    return found.texts
  }

  async function requireRead(tx: Tx, call: WriteCall, id: string): Promise<void> {
    const texts = await textsOf(tx, call, id)
    const scope = await call.scopeIn(tx)
    const open = await scope.keep(texts, ({ kind, id: one }) => ({ [kind === 'blueprint' ? 'blueprints' : 'requirements']: [one] }))
    if (open.length < texts.length) throw new ToolRefused(heldBack(texts[0]?.key ?? id))
    const unread: string[] = []
    for (const one of texts) {
      if (!(await served.wasWholeTextWithThisMarkSentTo(tx, call.actor.agent.id, one))) unread.push(one.key ?? one.id)
    }
    if (unread.length) throw new ToolRefused(notRead(unread))
  }

  async function answer({ records: changed, facts: { revision } }: Outcome, call: Call) {
    const target = changed.find(({ kind }) => kind === 'blueprint')
    const found = target && await db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      if (!(await scope.keep([target], ({ id }) => ({ blueprints: [id] }))).length) return null
      const row = await reads.blueprint(tx, call.actor, target.id)
      const approved = row?.data.approved
      const pins = approved?.revision === revision ? approved?.requirements ?? [] : []
      const keys = new Map(pins.length ? (await reads.list(tx, call.actor, 'requirement', pins.map(({ id }) => id))).map(({ id, key }) => [id, key]) : [])
      const open = await scope.keep(pins, ({ id }) => ({ requirements: [id] }))
      return row && { row, isLatest: approved?.revision === revision, isCut: open.length < pins.length, requirements: open.map(({ id, revision: n }) => ({ id, key: keys.get(id) ?? id, revision: n })) }
    })
    if (!target || !found) throw new ToolRefused(MISSING)
    const { row: { id, rev, words, outside, data: { key, title: given } }, isLatest, isCut, requirements } = found
    const title = oneLine(given)
    const done = target.before === target.after ? 'unchanged' : 'approved'
    const hasMoved = rev !== target.after
    return {
      text: [
        lineOf('blueprint', { id }, { own: key }, { own: words }, { own: `revision ${rev}` }), fenced(title, outside),
        done === 'approved' ? `Approved as revision ${revision} of its text.` : `Nothing changed: revision ${revision} of its text was approved already.`,
        ...(requirements.length ? [`With ${listed.format(requirements.map(one => `${one.key} revision ${one.revision}`))}.`] : []),
        ...(isCut ? ['It was approved with more requirements, which are gone or not open to this connection now.'] : []),
        ...(isLatest ? [] : ['Another revision was approved since, so the requirements of this one are not listed.']),
        ...(hasMoved ? ['Somebody has changed it since. Read it again before you go on.'] : []),
      ].join('\n'),
      data: { kind: 'blueprint', id, key, rev, change: done, status: words, title, outside, approved_revision: revision, ...(isLatest ? { requirements } : { approved_again_since: true }), ...(isCut && { requirements_left_out: true }), ...(hasMoved && { changed_since: true }) },
    }
  }

  const approveBlueprint: WriteTool<typeof input> = {
    name: 'approve_blueprint',
    title: 'Approve a blueprint',
    words: 'Approves a blueprint and its requirements for the person, so that work orders can be cut from it. Read each of them to the end first.',
    app: 'factory', level: 'full', writes: true, destructive: false, idempotent: true,
    input, facts: { revision: 'number' },
    async write({ id: name }, call) {
      const { id, marks } = await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        const known = await reads.idOf(tx, call.actor, 'blueprint', name)
        if (known === null) throw new ToolRefused(MISSING)
        await scope.require({ blueprints: [known] })
        return { id: known, marks: Object.fromEntries((await textsOf(tx, call, known)).map(one => [one.id, one.mark])) }
      })
      const before = { blueprints: [id] }
      await call.act(({ actorFor, key: requestId }) => {
        const actor = afterReading(actorFor(before), tx => requireRead(tx, call, id), async (tx, touched) => {
          const approval = await reads.approval(tx, call.actor, id)
          await actorFor(before, { revision: approval?.revision ?? 0 }).done(tx, touched)
        })
        return plan.approveBlueprint(actor, id, { requestId, marks })
      })
    },
    answer,
  }

  async function decide(given: Review | Delivery, call: WriteCall) {
    const { workspace } = call.actor
    const after = 'review' in given ? given.review : given.after ?? null
    const current = await db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      const id = await reads.idOf(tx, call.actor, 'attempt', given.id)
      if (!id) throw new ToolRefused(MISSING)
      await scope.require({ workAttempts: [id] })
      const row = await reads.attempt(tx, call.actor, id)
      if (!row) throw new ToolRefused(MISSING)
      return row
    })
    const { attempt: { id, order, evidence, n } } = current
    const before = { workOrders: [order], workAttempts: [id], ...(after && { workReviews: [after] }) }
    const inspect = async (tx: Tx) => {
      const row = await reads.attempt(tx, call.actor, id)
      const latest = (await records.get(workspace, 'workOrders', order, { tx }))?.data
      if (!row || !latest || row.attempt.order !== order) throw new ToolRefused(MISSING)
      const scope = await call.scopeIn(tx)
      for (const repository of [latest.repository, row.attempt.repository, row.attempt.evidence?.repository]) if (repository) requireRepository(scope.grant, repository)
      if (latest.latestAttempt !== id) throw new ToolRefused('A newer attempt exists. Read the work order and its latest attempt.')
      if (row.attempt.review !== after) throw new ToolRefused(row.attempt.review ? 'Read the attempt and its latest review, then give the id of that review as after.' : 'This attempt has no review yet, so leave after out. The id you gave belongs to another attempt.')
      if (row.hasSteps) throw new ToolRefused('Part of this attempt was left out. Ask the person to review it.')
      if (row.results !== current.results || row.rev !== current.rev) throw new ToolRefused('Read the attempt and its latest results again.')
      if ('criteria' in given && given.criteria.length !== row.attempt.criteria.length) throw new ToolRefused('Give one verdict and reason for every criterion.')
      const seen = await served.wereWholePatchAndTheseResultsSentTo(tx, call.actor.agent.id, { id, patch: evidence?.patch ?? null, results: row.results }, page => {
        throw new ToolRefused(`Read page ${page} of the patch for this attempt, then continue to the end.`)
      })
      if (!seen) throw new ToolRefused('Read the attempt to the end for its latest results and review.')
    }
    try {
      await call.act(async ({ actorFor, key: requestId }) => {
        const actor = afterReading(actorFor(before), inspect, async (tx, touched) => {
          const saved = 'review' in given
            ? (await records.get(workspace, 'workOrders', order, { tx }))?.data?.latestDelivery
            : (await records.get(workspace, 'workAttempts', id, { tx }))?.data?.review
          if (!saved) throw new ToolRefused(MISSING)
          await actorFor(before, { id: saved }).done(tx, touched)
        })
        if ('review' in given) return reviews.deliver(actor, id, { requestId })
        const criteria = given.criteria.map(({ id: criterion, verdict, reason }) => ({ id: criterion, verdict, note: reason }))
        const review = given.decision === 'accept' ? reviews.accept : reviews.requestChanges
        return review(actor, id, { requestId, after, checkedAt: evidence?.again?.at ?? null, changesShown: !!evidence?.patch, criteria, note: given.note ?? '' })
      })
    } catch (error) {
      if (!(error instanceof HttpError && error.code === 'unproved')) throw error
      const slug = (await identity.account(workspace))?.workspace?.slug
      const link = `${config.apps['factory'] ?? config.taskOrigin}${slug ? '/' + slug : ''}/work-order/${encodeURIComponent(current.order)}/review?attempt=${n}`
      throw new ToolRefused(`Ask the person to review at ${link}\nNot proved: ${error.message}`)
    }
  }

  const full = { app: 'factory', level: 'full', writes: true, destructive: false, idempotent: true, facts: { id: 'id' }, write: decide } as const
  const reviewWork: WriteTool<typeof reviewInput> = {
    ...full, name: 'review_work', title: 'Review work', input: reviewInput,
    words: 'Read the attempt and every patch page first. Judge each criterion. Asking for changes starts no build.',
    async answer({ facts }, call) {
      const id = String(facts['id'])
      const found = await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        if (!(await scope.keep([id], one => ({ workReviews: [one] }))).length) return null
        return reads.review(tx, call.actor, id)
      })
      if (!found) throw new ToolRefused(MISSING)
      const { decision } = found.review
      return { text: lineOf('Review', { id }, decision), data: { kind: 'review', id, decision } }
    },
  }
  const deliverWork: WriteTool<typeof deliverInput> = {
    ...full, name: 'deliver_work', title: 'Deliver work', input: deliverInput,
    words: 'Reread the accepted attempt. Give its review id to open a pull request, never merge. Use wait on the delivery.',
    async answer({ facts }, call) {
      const id = String(facts['id'])
      await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        if (!(await scope.keep([id], one => ({ workDeliveries: [one] }))).length) throw new ToolRefused(MISSING)
        const row = await reads.delivery(tx, call.actor, id)
        if (!row) throw new ToolRefused(MISSING)
        requireRepository(scope.grant, row.delivery.repository)
      })
      return { text: lineOf('Delivery', { id }, { own: 'Use wait with this id.' }), data: { kind: 'delivery', id } }
    },
  }
  return [approveBlueprint, reviewWork, deliverWork]
}
