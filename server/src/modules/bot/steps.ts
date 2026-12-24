import { newId, ToolRefused, type AccountId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Voice } from './voice.ts'
import { firstWords, safeTitle } from './words.ts'

const MOST_STEPS = 3
const DAY_MS = 24 * 60 * 60_000
const ENDED = new Set(['canceled', 'duplicate'])

export type TakeWork = (tx: Tx, accountId: AccountId, step: { id: string; keys: string[]; item: string | null }) => Promise<boolean>

type Step = { id: string; turn_id: string; item_id: string | null; entries: string[]; keys: string[]; text: string }

type Place = { turnId: string; channel: string; belongsTo: string | null }

export type Steps = {
  propose(tx: Tx, accountId: AccountId, turnId: string, item: string | null, messages: readonly string[]): Promise<string>
  settle(tx: Tx, accountId: AccountId, place: Place, held: boolean): Promise<number>
  drop(tx: Tx, accountId: AccountId, turnId: string): Promise<string[]>
  decide(tx: Tx, accountId: AccountId, message: { id: string; channel: string }, turnId: string, yes: boolean): Promise<void>
}

const quoted = (step: Step): string => `“${safeTitle(firstWords(step.text))}”`

export async function atHand(db: Queryable, turnId: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `select e.id from bot_entries e join bot_turns t on t.id = $1 and t.account_id = e.account_id
     where e.kind = 'message' and e.author = 'person' and e.origin = 'own' and e.text is not null and e.content->'files' = '[]'
       and (e.id = any(t.carried) or exists (select 1 from bot_turn_entries m where m.turn_id = t.id and m.entry_id = e.id))
       and not exists (select 1 from bot_step_entries s join bot_steps p on p.id = s.step_id where s.entry_id = e.id and p.turn_id <> t.id)
     order by e.at, e.seq`,
    [turnId],
  )
  return rows.map(row => row.id)
}

const stepsOf = async (tx: Tx, accountId: AccountId, turnId: string, state: 'proposed' | 'asked'): Promise<Step[]> => (await tx.query<Step>(
  `select s.id, s.turn_id, s.item_id, coalesce(m.entries, '{}') as entries, coalesce(m.keys, '{}') as keys, coalesce(m.text, '') as text
   from bot_steps s left join lateral (
     select array_agg(e.id order by e.at, e.seq) as entries, array_agg(e.key order by e.at, e.seq) as keys, string_agg(e.text, E'\\n' order by e.at, e.seq) as text
     from bot_step_entries b join bot_entries e on e.id = b.entry_id where b.step_id = s.id and b.account_id = s.account_id) m on true
   where s.account_id = $1 and s.turn_id = $2 and s.state = $3 order by s.id for update of s`,
  [accountId, turnId, state],
)).rows

async function close(tx: Tx, steps: readonly Step[], state: 'dropped' | 'refused'): Promise<void> {
  const ids = steps.map(step => step.id)
  await tx.query('update bot_steps set state = $2 where id = any($1)', [ids, state])
  await tx.query('delete from bot_step_entries where step_id = any($1)', [ids])
}

export function createSteps({ clock, log }: Pick<Platform, 'clock' | 'log'>, records: Pick<WorkspaceHandle, 'issue' | 'get'>, voice: Voice, takeWork: () => TakeWork | null): Steps {
  async function openItem(tx: Tx, accountId: AccountId, id: string) {
    const issue = await records.issue(accountId, id, { tx })
    return issue && !ENDED.has(String(issue.status)) ? issue : null
  }

  async function refusal(tx: Tx, accountId: AccountId, step: Step): Promise<string | null> {
    if (!step.keys.length) return 'I didn’t start anything, because the message that asked for it is gone.'
    if (step.item_id !== null && !(await openItem(tx, accountId, step.item_id))) return `I didn’t add ${quoted(step)} to ${step.item_id}, because ${step.item_id} is closed or deleted. Send it again to make it new work.`
    if (await takeWork()?.(tx, accountId, { id: step.id, keys: step.keys, item: step.item_id })) return null
    return `I couldn’t start ${quoted(step)}. Send it again to try once more.`
  }

  async function take(tx: Tx, accountId: AccountId, place: Place, steps: readonly Step[]): Promise<void> {
    for (const step of steps) {
      const why = await refusal(tx, accountId, step)
      if (why === null) await tx.query("update bot_steps set state = 'taken' where id = $1", [step.id])
      else {
        await close(tx, [step], 'refused')
        await voice.say(tx, accountId, { key: `step:${step.id}:refused`, channel: place.channel, text: why, belongsTo: step.entries.at(-1) ?? place.belongsTo })
      }
      log.info('bot.step', { stepId: step.id, turnId: step.turn_id, accountId, continues: step.item_id !== null, taken: why === null })
    }
  }

  async function ask(tx: Tx, accountId: AccountId, place: Place, steps: readonly Step[]): Promise<void> {
    const actions = await Promise.all(steps.map(async step => (step.item_id === null ? `Start ${quoted(step)}` : `Add ${quoted(step)} to ${step.item_id} ${safeTitle((await records.issue(accountId, step.item_id, { tx }))?.title ?? '')}`)))
    const items = steps.flatMap(step => step.item_id ?? [])
    await voice.say(tx, accountId, {
      key: `turn:${place.turnId}:steps`, channel: place.channel, belongsTo: place.belongsTo, origin: items.length ? 'outside' : 'legan', ...(items.length && { items }),
      text: `${actions.length === 1 ? `${actions[0]}?` : `Do this?\n${actions.map(action => `• ${action}`).join('\n')}`}\n\nI ask because I read text from someone else first. Answer yes or no.`,
      question: { reason: 'step', answers: [{ id: 'yes', label: 'Do it' }, { id: 'no', label: 'Leave it' }], expiresAt: new Date(clock.now().getTime() + DAY_MS) },
    })
    await tx.query("update bot_steps set state = 'asked' where id = any($1)", [steps.map(step => step.id)])
  }

  return {
    async propose(tx, accountId, turnId, item, messages) {
      const wanted = [...new Set(messages)]
      const hand = await atHand(tx, turnId)
      const strange = wanted.find(id => !hand.includes(id))
      if (strange) throw new ToolRefused(`${strange} can’t be used. Use only messages under “Answer these now” or “Still open”, and each one once.`)
      if (item !== null && !(await openItem(tx, accountId, item))) {
        const about = (await records.get(accountId, 'documents', item, { tx }))?.data?.issue
        throw new ToolRefused(typeof about === 'string' ? `${item} is a document. Continue its item ${about} instead.` : `${item} is not an open item. Use find_work to see what is.`)
      }
      const steps = await stepsOf(tx, accountId, turnId, 'proposed')
      const used = steps.find(step => step.entries.some(id => wanted.includes(id)))
      if (used) {
        if (used.item_id === item && used.entries.length === wanted.length && used.entries.every(id => wanted.includes(id))) return 'Noted already.'
        throw new ToolRefused('A message can be used for one step only. Tell the person what you left out.')
      }
      if (steps.length >= MOST_STEPS) throw new ToolRefused(`At most ${MOST_STEPS} steps in one answer. Tell the person what you left out.`)
      const id = newId('step', clock.now().getTime())
      await tx.query('insert into bot_steps (id, account_id, turn_id, item_id) values ($1, $2, $3, $4)', [id, accountId, turnId, item])
      await tx.query('insert into bot_step_entries (entry_id, step_id, account_id) select unnest($3::text[]), $1, $2', [id, accountId, wanted])
      return 'Noted. Legan does it when your answer ends, or asks the person first, and tells them. Don’t say that it has started.'
    },

    async settle(tx, accountId, place, held) {
      const steps = await stepsOf(tx, accountId, place.turnId, 'proposed')
      if (steps.length) await (held ? ask : take)(tx, accountId, place, steps)
      return steps.length
    },

    async drop(tx, accountId, turnId) {
      const steps = [...(await stepsOf(tx, accountId, turnId, 'proposed')), ...(await stepsOf(tx, accountId, turnId, 'asked'))]
      if (steps.length) await close(tx, steps, 'dropped')
      return steps.map(step => step.text)
    },

    async decide(tx, accountId, message, turnId, yes) {
      const steps = await stepsOf(tx, accountId, turnId, 'asked')
      if (yes) return take(tx, accountId, { turnId, channel: message.channel, belongsTo: message.id }, steps)
      await close(tx, steps, 'dropped')
      await voice.say(tx, accountId, { key: `turn:${turnId}:left`, channel: message.channel, text: 'All right, I’ll leave it.', belongsTo: message.id })
    },
  }
}
