import type { Hono } from 'hono'
import { HttpError, type AccountId, type Env, type Platform, type Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { lockConversation } from './entries.ts'
import { SAID, type Buttons } from './buttons.ts'
import type { Voice } from './voice.ts'
import { lineOf, type Item } from './words.ts'

const HIDDEN = 'work on one of your issues'

type Undone = { is: 'stopped' | 'stopping' | 'shared' | 'ended'; item: Item; message: 'off' | 'there' | null }

export type UndoWork = (tx: Tx, accountId: AccountId, steps: Array<{ keys: string[]; item: string | null }>) => Promise<Undone[] | null>

export type Undo = {
  press(accountId: AccountId, entryId: string): Promise<string | null>
  routes(app: Hono<Env>): void
}

const ENDED = 'This work has already ended, so nothing has changed.'
const INSTEAD = 'Send it again the way you meant it.'
const GONE = 'You deleted the message this work came from, so I can’t find the work. Send /stop to stop everything.'

const LEFT = { off: ' I took your message off it again.', there: ' Your message is still there; delete it if it doesn’t belong.' }

const shared = (work: string): string => `Other messages of yours are in ${work} too, so I didn’t stop it. Send /stop to stop everything.`

function sentence({ is, item, message }: Undone): string {
  const work = item.hidden ? HIDDEN : lineOf(item)
  if (is === 'ended') return `${item.hidden ? 'Work on one of your issues' : work} had already ended.`
  if (is === 'shared') return shared(work)
  return `${is === 'stopped' ? 'Stopped' : 'Stopping'}: ${work}.${message ? LEFT[message] : ''}`
}

const isUndone = ({ is }: Undone): boolean => is === 'stopped' || is === 'stopping'

export function createUndo({ db, clock, log }: Pick<Platform, 'db' | 'clock' | 'log'>, identity: Pick<IdentityHandle, 'requireAccount'>, voice: Voice, buttons: Pick<Buttons, 'settle'>, undoWork: () => UndoWork | null): Undo {
  const press = (accountId: AccountId, entryId: string) => db.tx(async tx => {
    await lockConversation(tx, accountId)
    const { rows } = await tx.query<{ channel: string; turn: string; open: boolean }>(
      "select channel, split_part(key, ':', 2) as turn, content ? 'undo' as open from bot_entries where account_id = $1 and id = $2 and kind = 'message' and key like 'turn:%:answer' for update",
      [accountId, entryId],
    )
    const answer = rows[0]
    if (!answer) return null
    if (!answer.open) return ENDED
    const { rows: steps } = await tx.query<{ item: string | null; keys: string[]; ids: string[] }>(
      `select s.item_id as item, array_agg(e.key order by e.at, e.seq) as keys, array_agg(e.id) as ids from bot_steps s join bot_step_entries b on b.step_id = s.id join bot_entries e on e.id = b.entry_id
       where s.account_id = $1 and s.turn_id = $2 and s.state = 'taken' group by s.id order by min(e.at), min(e.seq)`,
      [accountId, answer.turn],
    )
    if (!steps.length) return GONE
    const done = await undoWork()?.(tx, accountId, steps)
    if (!done) return SAID.early
    log.info('bot.undone', { accountId, entryId, steps: done.map(({ is, message }) => ({ is, message })) })
    if (!done.some(isUndone) && done.some(({ is }) => is === 'shared')) return shared('this work')
    await tx.query("update bot_entries set content = content - 'undo', changed_at = $2 where id = $1", [entryId, clock.now()])
    await buttons.settle(tx, accountId, entryId, null)
    if (!done.some(isUndone)) return ENDED
    const lines = done.map(sentence)
    const items = done.flatMap(({ item }) => item.id ?? [])
    const namesWork = done.some(({ item }) => !item.hidden)
    await voice.say(tx, accountId, { key: `undo:${entryId}`, channel: answer.channel, text: `${lines.join('\n')}${lines.length > 1 ? '\n\n' : ' '}${INSTEAD}`, belongsTo: entryId, quotes: steps.flatMap(step => step.ids), origin: namesWork ? 'outside' : 'legan', ownOnly: !namesWork, ...(items.length && { items }) })
    return SAID.taken
  })

  return {
    press,
    routes(app) {
      app.post('/bot/entries/:id/undo', async ctx => {
        const said = await press(await identity.requireAccount(ctx), ctx.req.param('id'))
        if (said === null) throw new HttpError(404, 'message_deleted', 'This message is deleted.')
        return ctx.json({ said })
      })
    },
  }
}
