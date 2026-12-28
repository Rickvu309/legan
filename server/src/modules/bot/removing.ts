import { createHash } from 'node:crypto'
import { HttpError, type AccountId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import { takeOver, type ZoneShown } from './controls.ts'
import { edgesOf } from './day.ts'
import { APP, card, withReplies } from './entries.ts'
import type { Thinking, Turns } from './turns.ts'
import { firstWords, safeTitle } from './words.ts'

export type Unsent = { key: string; channel: string }

export type Sent = {
  lock(tx: Tx, accountId: AccountId): Promise<void>
  about(tx: Tx, accountId: AccountId, keys: readonly string[]): Promise<string[]>
  forget(tx: Tx, accountId: AccountId, keys: readonly string[] | 'all', unsent: readonly Unsent[]): Promise<void>
}

export type Day = { day: string; zone: string; messages: number; facts: number; closedFacts: number; said: string; seen: string }

export type Removing = {
  one(accountId: AccountId, entryId: string): Promise<string[] | null>
  all(accountId: AccountId): Promise<void>
  onDay(accountId: AccountId, day: string, shown: ZoneShown): Promise<Day>
  day(accountId: AccountId, day: string, shown: ZoneShown, seen?: string): Promise<Day>
}

type Message = { id: string; key: string }

type Shown = Message & { subkind: string | null; item_id: string | null; at: Date }

type Counts = Pick<Day, 'messages' | 'facts' | 'closedFacts'>

type Found = { about: string[]; gone: Message[] }

type Going = { entries: string[]; facts: string[]; closedFacts: string[] }

type Taken = Unsent & { id: string; unsent: boolean }

const TAKEN = `returning id, key, channel, author = 'legan' and channel <> '${APP}' and sent_at is null as unsent`

const unsentOf = (rows: readonly Taken[]): Unsent[] => rows.filter(row => row.unsent).map(({ key, channel }) => ({ key, channel }))

const ALL_LIMITS = { work: 'deleting a conversation', queryMs: 120_000 }
const DAY_LIMITS = { work: 'deleting a day', queryMs: 120_000 }
const NO_DAY = 'That is not a day.'
const DAY_CHANGED = 'This day has changed since you looked. Look again before you delete it.'

const counted = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`

function isDay(day: string): boolean {
  const at = /^[1-9]\d{3}-\d\d-\d\d$/.test(day) ? new Date(`${day}T00:00:00Z`) : null
  return at !== null && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day)
}

function sayDay(day: string, { zone, isAsked }: ZoneShown, { messages, facts, closedFacts }: Counts): string {
  const name = `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))}${isAsked ? '' : `, in the time zone ${zone}`}`
  if (!messages) return `There is nothing to delete on ${name}.`
  const parts = [
    `${counted(messages, 'message', 'messages')} (my replies included)`,
    ...(facts ? [counted(facts, 'thing I remember', 'things I remember')] : []),
    ...(closedFacts ? [`${counted(closedFacts, 'thing', 'things')} I remembered before you corrected ${closedFacts === 1 ? 'it' : 'them'}`] : []),
  ]
  return `This deletes ${new Intl.ListFormat('en-GB').format(parts)} from ${name}. Work that has already started stays, and so do mails and Telegram messages that were already sent.`
}

function dayOf(day: string, shown: ZoneShown, going: Going): Day {
  const counts = countsOf(going)
  return { day, zone: shown.zone, ...counts, said: sayDay(day, shown, counts), seen: seenIn(going) }
}

async function messagesOn(db: Queryable, accountId: AccountId, day: string, zone: string, until: Date): Promise<Shown[]> {
  const { from, to } = edgesOf(day, zone)
  const { rows } = await db.query<Shown>(
    `select id, key, subkind, item_id, at from bot_entries
     where account_id = $1 and at >= $2 and at < $3 and at <= $4 and subkind is distinct from 'deleted'
     order by at, seq`,
    [accountId, from, to, until],
  )
  return rows
}

async function goingWith(db: Queryable, accountId: AccountId, entries: string[]): Promise<Going> {
  const { rows } = await db.query<{ id: string; closed: boolean }>('select id, closed_at is not null as closed from bot_facts where account_id = $1 and entry_id = any($2)', [accountId, entries])
  return { entries, facts: rows.filter(fact => !fact.closed).map(fact => fact.id), closedFacts: rows.filter(fact => fact.closed).map(fact => fact.id) }
}

const countsOf = ({ entries, facts, closedFacts }: Going): Counts => ({ messages: entries.length, facts: facts.length, closedFacts: closedFacts.length })

const seenIn = ({ entries, facts, closedFacts }: Going): string => createHash('sha256').update(JSON.stringify([entries, facts, closedFacts].map(ids => ids.toSorted()))).digest('base64url')

const formerWords = (text: string): string => {
  const line = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()
  return line.length > 80 ? `${line.slice(0, 79).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…` : line
}

async function unlinkedQuotes(tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<string[]> {
  const { rows } = await tx.query<{ text: string }>("select text from bot_entries where account_id = $1 and id = any($2) and author = 'person' and text <> ''", [accountId, ids])
  const words = new Set(rows.flatMap(({ text }) => [firstWords(text), formerWords(text)]).flatMap(said => [said, safeTitle(said)]))
  const quotes = [...words].flatMap(said => [`“${said}”`, `“${said} `, ` ${said}”`])
  const { rows: said } = await tx.query<{ id: string }>(
    `select id from bot_entries where account_id = $1 and author = 'legan' and (key like 'command:%' or key like 'step:%:refused' or key like 'turn:%:steps') and not content ? 'quotes'
       and exists (select 1 from unnest($2::text[]) as quote where strpos(text, quote) > 0)`,
    [accountId, quotes],
  )
  return said.map(row => row.id)
}

async function leaveCards(tx: Tx, accountId: AccountId, entries: readonly Shown[]): Promise<void> {
  const first = new Map<string, Shown>()
  for (const entry of entries) if (entry.item_id && entry.subkind !== 'deleted' && !first.has(entry.item_id)) first.set(entry.item_id, entry)
  if (!first.size) return
  const { rows } = await tx.query<{ item_id: string }>('select distinct item_id from bot_entries where account_id = $1 and item_id = any($2)', [accountId, [...first.keys()]])
  for (const { item_id: itemId } of rows) first.delete(itemId)
  for (const [itemId, { id, at }] of first) await card(tx, accountId, { key: `deleted:${id}`, subkind: 'deleted', origin: 'legan', channel: APP, itemId, content: {}, at })
}

export function createRemoving({ db, log, clock }: Pick<Platform, 'db' | 'log' | 'clock'>, turns: Turns, thinking: () => Thinking | null, sent: () => Sent | null): Removing {
  async function stopped(accountId: AccountId, ended: readonly string[]): Promise<void> {
    for (const turn of ended) await thinking()?.stop(accountId, turn)
  }

  async function withTheirReplies(tx: Tx, accountId: AccountId, messages: readonly Message[]): Promise<Found> {
    const wanted = messages.map(message => message.id)
    const about = (await sent()?.about(tx, accountId, messages.map(message => message.key))) ?? []
    return { about, gone: await withReplies(tx, accountId, [...wanted, ...(await unlinkedQuotes(tx, accountId, wanted))], about) }
  }

  async function takeWithReplies(tx: Tx, accountId: AccountId, messages: readonly Message[], found?: Found): Promise<Going> {
    const { about, gone } = found ?? (await withTheirReplies(tx, accountId, messages))
    const ids = gone.map(entry => entry.id)
    await turns.closeAsked(tx, accountId, ids)
    await takeOver(tx, accountId, { entryIds: ids })
    const going = await goingWith(tx, accountId, ids)
    const { rows } = await tx.query<Taken>(`delete from bot_entries where account_id = $1 and id = any($2) ${TAKEN}`, [accountId, ids])
    await sent()?.forget(tx, accountId, [...new Set([...messages.map(message => message.key), ...about, ...gone.map(entry => entry.key)])], unsentOf(rows))
    return { ...going, entries: rows.map(row => row.id) }
  }

  async function takeDay(tx: Tx, accountId: AccountId, day: string, zone: string, seen: string | undefined): Promise<{ ended: string[]; gone: Going }> {
    const ended: string[] = []
    const gone: Going = { entries: [], facts: [], closedFacts: [] }
    const taken: Shown[] = []
    await turns.lock(tx, accountId)
    const until = clock.now()
    const find = async () => {
      const entries = await messagesOn(tx, accountId, day, zone, until)
      return { entries, found: await withTheirReplies(tx, accountId, entries) }
    }
    const refuseOther = (going: Going) => {
      if (seen !== undefined && seenIn(going) !== seen) throw new HttpError(409, 'day_changed', DAY_CHANGED)
    }
    let { entries, found } = await find()
    refuseOther(await goingWith(tx, accountId, found.gone.map(entry => entry.id)))
    for (;;) {
      ended.push(...(await turns.restart(tx, accountId)))
      if (!entries.length) break
      ended.push(...(await turns.without(tx, accountId, entries.map(entry => entry.id))))
      const now = await takeWithReplies(tx, accountId, entries, found)
      gone.entries.push(...now.entries)
      gone.facts.push(...now.facts)
      gone.closedFacts.push(...now.closedFacts)
      taken.push(...entries)
      ;({ entries, found } = await find())
    }
    refuseOther(gone)
    await leaveCards(tx, accountId, taken)
    return { ended, gone }
  }

  return {
    async onDay(accountId, day, shown) {
      if (!isDay(day)) throw new HttpError(400, 'invalid_day', NO_DAY)
      const going = await db.tx(async tx => {
        const { gone } = await withTheirReplies(tx, accountId, await messagesOn(tx, accountId, day, shown.zone, clock.now()))
        return goingWith(tx, accountId, gone.map(entry => entry.id))
      }, DAY_LIMITS)
      return dayOf(day, shown, going)
    },

    async day(accountId, day, shown, seen) {
      if (!isDay(day)) throw new HttpError(400, 'invalid_day', NO_DAY)
      const { ended, gone } = await db.tx(tx => takeDay(tx, accountId, day, shown.zone, seen), DAY_LIMITS)
      await stopped(accountId, ended)
      log.info('bot.day_deleted', { accountId, messages: gone.entries.length, stopped: ended.length })
      return dayOf(day, shown, gone)
    },

    async one(accountId, entryId) {
      const done = await db.tx(async tx => {
        const ended = await turns.without(tx, accountId, [entryId])
        const { rows } = await tx.query<Shown>('select id, key, subkind, item_id, at from bot_entries where account_id = $1 and id = $2', [accountId, entryId])
        const entry = rows[0]
        if (!entry) return null
        ended.push(...(await turns.restart(tx, accountId, entry.at)))
        const { entries: gone } = await takeWithReplies(tx, accountId, [entry])
        if (!gone.includes(entryId)) return null
        await leaveCards(tx, accountId, [entry])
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
        await sent()?.lock(tx, accountId)
        await takeOver(tx, accountId)
        const { rows, rowCount } = await tx.query<Taken>(`delete from bot_entries where account_id = $1 ${TAKEN}`, [accountId])
        await sent()?.forget(tx, accountId, 'all', unsentOf(rows))
        return { ended: closed.turns, messages: rowCount }
      }, ALL_LIMITS)
      await stopped(accountId, ended)
      log.info('bot.conversation_deleted', { accountId, messages, stopped: ended.length })
    },
  }
}
