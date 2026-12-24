import { HttpError, type AccountId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import { APP, card } from './entries.ts'
import { deleteMessage } from './facts.ts'
import type { Thinking, Turns } from './turns.ts'

export type Forget = (tx: Tx, accountId: AccountId, keys: readonly string[] | 'all') => Promise<void>

export type Day = { day: string; zone: string; messages: number; facts: number; closedFacts: number; said: string }

export type Removing = {
  one(accountId: AccountId, entryId: string): Promise<boolean>
  all(accountId: AccountId): Promise<void>
  onDay(accountId: AccountId, day: string): Promise<Day>
  day(accountId: AccountId, day: string, zone: string): Promise<Day>
}

const AT_ONCE = 100

const counted = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`

function isDay(day: string): boolean {
  const at = /^[1-9]\d{3}-\d\d-\d\d$/.test(day) ? new Date(`${day}T00:00:00Z`) : null
  return at !== null && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day)
}

function sayDay(day: string, messages: number, facts: number): string {
  const name = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
  if (!messages) return `There is nothing to delete on ${name}.`
  return `${counted(messages, 'message', 'messages')} and ${counted(facts, 'remembered thing', 'remembered things')} from ${name} will be deleted for good. Work that has already started stays, and so do mails and Telegram messages that were already sent.`
}

async function entriesOn(db: Queryable, accountId: AccountId, day: string, zone: string, until: Date): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `with day as (select id, at, seq from bot_entries where account_id = $1 and at >= $2::date::timestamp at time zone $3 and at < ($2::date + 1)::timestamp at time zone $3 and at <= $4 and subkind is distinct from 'deleted')
     select id from (
       select e.id, 0 as part, e.at, e.seq from bot_entries e
         where e.account_id = $1 and e.author = 'legan' and e.kind in ('message', 'question') and e.at >= ($2::date + 1)::timestamp at time zone $3
           and (e.belongs_to in (select id from day) or exists (select 1 from day where e.content->'replies' ? day.id))
       union all select id, 1, at, seq from day) found
     order by part, at desc, seq desc`,
    [accountId, day, zone, until],
  )
  return rows.map(row => row.id)
}

export function createRemoving({ db, log, clock }: Pick<Platform, 'db' | 'log' | 'clock'>, turns: Turns, thinking: () => Thinking | null, forget: () => Forget | null, zoneOf: (accountId: AccountId) => Promise<string | null>): Removing {
  async function stopped(accountId: AccountId, ended: readonly string[]): Promise<void> {
    for (const turn of ended) await thinking()?.stop(accountId, turn)
  }

  async function take(tx: Tx, accountId: AccountId, entryId: string): Promise<string[] | null> {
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
  }

  async function seen(accountId: AccountId, day: string): Promise<Day & { ids: string[] }> {
    if (!isDay(day)) throw new HttpError(400, 'invalid_day', 'That is not a day.')
    const zone = (await zoneOf(accountId)) ?? 'UTC'
    const ids = await entriesOn(db, accountId, day, zone, clock.now())
    const { rows } = await db.query<{ facts: number; closed: number }>('select count(*) filter (where closed_at is null)::int as facts, count(closed_at)::int as closed from bot_facts where account_id = $1 and entry_id = any($2)', [accountId, ids])
    const { facts = 0, closed = 0 } = rows[0] ?? {}
    return { day, zone, messages: ids.length, facts, closedFacts: closed, said: sayDay(day, ids.length, facts), ids }
  }

  return {
    async onDay(accountId, day) {
      const { ids: _ids, ...shown } = await seen(accountId, day)
      return shown
    },

    async day(accountId, day, zone) {
      const { ids, ...gone } = await seen(accountId, day)
      if (gone.zone !== zone) throw new HttpError(409, 'zone_changed', 'Your time zone has changed, so this day begins and ends at another time. Nothing is deleted. Look at the day again.')
      for (let from = 0; from < ids.length; from += AT_ONCE) {
        await stopped(accountId, await db.tx(async tx => {
          const ended = await turns.restart(tx, accountId)
          for (const id of ids.slice(from, from + AT_ONCE)) ended.push(...((await take(tx, accountId, id)) ?? []))
          return ended
        }))
      }
      log.info('bot.day_deleted', { accountId, messages: gone.messages })
      return gone
    },

    async one(accountId, entryId) {
      const ended = await db.tx(tx => take(tx, accountId, entryId))
      if (!ended) return false
      await stopped(accountId, ended)
      log.info('bot.message_deleted', { accountId, stopped: ended.length })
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
