import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import { takeOver } from './controls.ts'
import { APP, card, withReplies } from './entries.ts'
import type { Thinking, Turns } from './turns.ts'
import { firstWords, safeTitle } from './words.ts'

export type Sent = {
  about(tx: Tx, accountId: AccountId, keys: readonly string[]): Promise<string[]>
  forget(tx: Tx, accountId: AccountId, keys: readonly string[] | 'all'): Promise<void>
}

export type Removing = { one(accountId: AccountId, entryId: string): Promise<string[] | null>; all(accountId: AccountId): Promise<void> }

async function unlinkedQuotes(tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<string[]> {
  const { rows } = await tx.query<{ text: string }>("select text from bot_entries where account_id = $1 and id = any($2) and author = 'person' and text <> ''", [accountId, ids])
  const quotes = rows.flatMap(({ text }) => [firstWords(text), safeTitle(firstWords(text))]).flatMap(words => [`“${words}”`, `“${words} `, ` ${words}”`])
  const { rows: said } = await tx.query<{ id: string }>(
    `select id from bot_entries where account_id = $1 and author = 'legan' and (key like 'command:%' or key like 'step:%:refused' or key like 'turn:%:steps') and not content ? 'quotes'
       and exists (select 1 from unnest($2::text[]) as quote where strpos(text, quote) > 0)`,
    [accountId, quotes],
  )
  return said.map(row => row.id)
}

export function createRemoving({ db, log }: Pick<Platform, 'db' | 'log'>, turns: Turns, thinking: () => Thinking | null, sent: () => Sent | null): Removing {
  async function stopped(accountId: AccountId, ended: readonly string[]): Promise<void> {
    for (const turn of ended) await thinking()?.stop(accountId, turn)
  }

  async function takeWithReplies(tx: Tx, accountId: AccountId, messages: ReadonlyArray<{ id: string; key: string }>): Promise<string[]> {
    const keys = messages.map(message => message.key)
    const about = (await sent()?.about(tx, accountId, keys)) ?? []
    const wanted = messages.map(message => message.id)
    const gone = await withReplies(tx, accountId, [...wanted, ...(await unlinkedQuotes(tx, accountId, wanted))], about)
    const ids = gone.map(entry => entry.id)
    await turns.closeAsked(tx, accountId, ids)
    await takeOver(tx, accountId, { entryIds: ids })
    const { rows } = await tx.query<{ id: string }>('delete from bot_entries where account_id = $1 and id = any($2) returning id', [accountId, ids])
    await sent()?.forget(tx, accountId, [...new Set([...keys, ...about, ...gone.map(entry => entry.key)])])
    return rows.map(row => row.id)
  }

  return {
    async one(accountId, entryId) {
      const done = await db.tx(async tx => {
        const ended = await turns.without(tx, accountId, entryId)
        const { rows } = await tx.query<{ id: string; key: string; subkind: string | null; item_id: string | null; at: Date }>('select id, key, subkind, item_id, at from bot_entries where account_id = $1 and id = $2', [accountId, entryId])
        const entry = rows[0]
        if (!entry) return null
        ended.push(...(await turns.restart(tx, accountId, entry.at)))
        const gone = await takeWithReplies(tx, accountId, [entry])
        if (!gone.includes(entryId)) return null
        if (entry.item_id && entry.subkind !== 'deleted' && !(await tx.query('select 1 from bot_entries where account_id = $1 and item_id = $2 limit 1', [accountId, entry.item_id])).rowCount) {
          await card(tx, accountId, { key: `deleted:${entryId}`, subkind: 'deleted', origin: 'legan', channel: APP, itemId: entry.item_id, content: {}, at: entry.at })
        }
        return { ended, gone }
      })
      if (!done) return null
      await stopped(accountId, done.ended)
      log.info('bot.message_deleted', { accountId, replies: done.gone.length - 1, stopped: done.ended.length })
      return done.gone
    },

    async all(accountId) {
      const { ended, messages } = await db.tx(async tx => {
        const closed = await turns.close(tx, accountId)
        await takeOver(tx, accountId)
        const { rowCount } = await tx.query('delete from bot_entries where account_id = $1', [accountId])
        await sent()?.forget(tx, accountId, 'all')
        return { ended: closed.turns, messages: rowCount }
      })
      await stopped(accountId, ended)
      log.info('bot.conversation_deleted', { accountId, messages, stopped: ended.length })
    },
  }
}
