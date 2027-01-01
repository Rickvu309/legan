import { z } from 'zod'
import { ToolRefused, type Tx } from '../../../platform/index.ts'
import { fenced, lineOf } from '../kinds/facts.ts'
import { oneLine } from '../names.ts'
import { MISSING } from '../scope.ts'
import type { AgentTool, Call, JudgedActor, Outcome, ToolParts, WriteCall, WriteTool } from '../types.ts'

const input = { id: z.string().min(1).max(128).describe('The blueprint, such as BP-1.') }

const listed = new Intl.ListFormat('en', { type: 'conjunction' })

const heldBack = (key: string) => `${key} is linked to a requirement that is gone or not open to this connection, so nothing was approved. Only a person can approve it or remove the link, on its page.`

const notRead = (keys: readonly string[]) =>
  `Nothing was approved, because this connection was not sent the whole text of ${listed.format(keys)} as it is now, in the last 24 hours. Read ${keys.length === 1 ? 'it' : 'each'} with read, and go on with from until there is no more. Then approve again. If read says that a part was left out or could not be opened, only a person can approve this blueprint, on its page.`

export function decideTools({ platform: { db }, factory: { plan, read: reads }, served }: Pick<ToolParts, 'platform' | 'factory' | 'served'>): readonly AgentTool[] {
  async function textsOf(tx: Tx, { actor }: Pick<WriteCall, 'actor'>, id: string) {
    const found = await reads.approval(tx, actor, id)
    if (!found) throw new ToolRefused(MISSING)
    return found.texts
  }

  async function requireRead(tx: Tx, call: WriteCall, id: string, marks: Readonly<Record<string, string>>): Promise<void> {
    const texts = await textsOf(tx, call, id)
    const scope = await call.scopeIn(tx)
    const open = await scope.keep(texts, ({ kind, id: one }) => ({ [kind === 'blueprint' ? 'blueprints' : 'requirements']: [one] }))
    if (open.length < texts.length) throw new ToolRefused(heldBack(texts[0]?.key ?? id))
    const unread: string[] = []
    for (const one of texts) {
      if (one.mark !== marks[one.id] || (one.id === '' && !(await served.wasWholeTextWithThisMarkSentTo(tx, call.actor.agent.id, one)))) unread.push(one.key ?? one.id)
    }
    if (unread.length) throw new ToolRefused(notRead(unread))
  }

  async function answer({ records, facts: { revision } }: Outcome, call: Call) {
    const target = records.find(({ kind }) => kind === 'blueprint')
    const found = target && await db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      if (!(await scope.keep([target], ({ id }) => ({ blueprints: [id] }))).length) return null
      const row = await reads.blueprint(tx, call.actor, target.id)
      const approved = row?.data.approved
      const pins = approved?.revision === revision ? approved?.requirements ?? [] : []
      const keys = new Map(pins.length ? (await reads.list(tx, call.actor, 'requirement', pins.map(({ id }) => id))).map(({ id, key }) => [id, key]) : [])
      return row && { row, isLatest: approved?.revision === revision, requirements: (await scope.keep(pins, ({ id }) => ({ requirements: [id] }))).map(({ id, revision: n }) => ({ id, key: keys.get(id) ?? id, revision: n })) }
    })
    if (!target || !found) throw new ToolRefused(MISSING)
    const { row: { id, rev, words, outside, data: { key, title: given } }, isLatest, requirements } = found
    const title = oneLine(given)
    const done = target.before === target.after ? 'unchanged' : 'approved'
    const hasMoved = rev !== target.after
    return {
      text: [
        lineOf('blueprint', { id }, { own: key }, { own: words }, { own: `revision ${rev}` }), fenced(title, outside),
        done === 'approved' ? `Approved as revision ${revision} of its text.` : `Nothing changed: revision ${revision} of its text was approved already.`,
        ...(requirements.length ? [`With ${listed.format(requirements.map(one => `${one.key} revision ${one.revision}`))}.`] : []),
        ...(isLatest ? [] : ['Another revision was approved since.']),
        ...(hasMoved ? ['Somebody has changed it since. Read it again before you go on.'] : []),
      ].join('\n'),
      data: { kind: 'blueprint', id, key, rev, change: done, status: words, title, outside, approved_revision: revision, requirements, ...(hasMoved && { changed_since: true }) },
    }
  }

  const approveBlueprint: WriteTool<typeof input> = {
    name: 'approve_blueprint',
    title: 'Approve a blueprint for the person',
    words: 'Approves a blueprint and its linked requirements for the person, exactly as this connection read them. Read the blueprint and every linked requirement to the end first: a text that was not read whole in the last 24 hours, or that changed since, is refused. The blueprint needs a text and a linked requirement, and each requirement needs acceptance criteria. Work orders can then be cut from the approved revision. The pages show that this agent approved it for the person.',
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
        const actor = actorFor(before)
        return plan.approveBlueprint({
          ...actor,
          async still(tx: Tx, about?: Parameters<JudgedActor['still']>[1]) {
            await actor.still(tx, about)
            await requireRead(tx, call, id, marks)
          },
          async done(tx: Tx, touched: Outcome['records'] | null) {
            const approval = await reads.approval(tx, call.actor, id)
            await actorFor(before, { revision: approval?.revision ?? 0 }).done(tx, touched)
          },
        }, id, { requestId, marks })
      })
    },
    answer,
  }

  return [approveBlueprint]
}
