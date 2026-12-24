import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import { APP, card } from './entries.ts'
import { deleteMessage } from './facts.ts'
import type { Thinking, Turns } from './turns.ts'

export type Forget = (tx: Tx, accountId: AccountId, keys: readonly string[] | 'all') => Promise<void>

export type Removing = { one(accountId: AccountId, entryId: string): Promise<boolean>; all(accountId: AccountId): Promise<void> }

export function createRemoving({ db, log }: Pick<Platform, 'db' | 'log'>, turns: Turns, thinking: () => Thinking | null, forget: () => Forget | null): Removing {
  async function stopped(accountId: AccountId, ended: readonly string[]): Promise<void> {
    for (const turn of ended) await thinking()?.stop(accountId, turn)
  }

  return {
    async one(accountId, entryId) {
      const stopping = await db.tx(async tx => {
        const ended = await turns.without(tx, accountId, entryId)
        const { rows } = await tx.query<{ key: string; subkind: string | null; item_id: string | null; at: Date }>('select key, subkind, item_id, at from bot_entries where account_id = $1 and id = $2 for update', [accountId, entryId])
        const entry = rows[0]
        if (!entry) return null
        ended.push(...(await turns.restart(tx, accountId, entry.at)))
        await deleteMessage(tx, accountId, entryId)
        await forget()?.(tx, accountId, [entry.key])
        if (entry.item_id && entry.subkind !== 'deleted' && !(await tx.query('select 1 from bot_entries where account_id = $1 and item_id = $2 limit 1', [accountId, entry.item_id])).rowCount) {
          await card(tx, accountId, { key: `deleted:${entryId}`, subkind: 'deleted', origin: 'legan', channel: APP, itemId: entry.item_id, content: {}, at: entry.at })
        }
        return ended
      })
      if (!stopping) return false
      await stopped(accountId, stopping)
      log.info('bot.message_deleted', { accountId, stopped: stopping.length })
      return true
    },

    async all(accountId) {
      const { ended, messages } = await db.tx(async tx => {
        const closed = await turns.close(tx, accountId)
        const { rowCount } = await tx.query('delete from bot_entries where account_id = $1', [accountId])
        await forget()?.(tx, accountId, 'all')
        return { ended: closed.turns, messages: rowCount }
      })
      await stopped(accountId, ended)
      log.info('bot.conversation_deleted', { accountId, messages, stopped: ended.length })
    },
  }
}
