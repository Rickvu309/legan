import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { isPaused, lockPerson, noteTakesOver, verdictOn, zoneFor, type Person, type Reached } from './controls.ts'
import { localAt, MORNING, noteDay, type Local } from './day.ts'
import { APP, holdBack, keepInApp, record } from './entries.ts'
import { behindNeeds, closedAmong, nowText, shownIn, type Behind, type FullNeed, type FullReader } from './needs.ts'
import type { Stops } from './stops.ts'
import type { Speak } from './voice.ts'

const NOTE_TOPIC = 'bot.note'
const MAY_HAVE_ARRIVED = 'lost_contact'
const DAY_MS = 24 * 60 * 60_000

type Late = { accountId: AccountId; key: string; day: string; at: number; due: string[]; about: Behind[] }

type Deps = {
  platform: Pick<Platform, 'db' | 'clock' | 'outbox' | 'log'>
  isSilent(): boolean
  records: Pick<WorkspaceHandle, 'list' | 'leganMayRead'>
  work: Pick<RunsHandle, 'latest'>
  needs: FullReader
  dueNow(accountId: AccountId): Promise<string[]>
  stops: Pick<Stops, 'add'>
  reached(accountId: AccountId): Promise<Reached>
  begun(): ((accountId: AccountId, key: string) => Promise<boolean>) | null
  speak(): Speak | null
  openLine(needs: readonly FullNeed[], slug: string | null): string
  askZone(tx: Tx, accountId: AccountId, person: Person, workspace: string | null, reached: Reached, channel: string): Promise<void>
}

export type DailyNote = { write(accountId: AccountId, day: string, zone: string | null, slug: string | null): Promise<void> }

const isNews = ({ reason, since }: FullNeed, last: number): boolean => reason !== 'working' && (reason !== 'finished' || Date.parse(since) > last)

const placeFor = (person: Person, reachable: Reached, local: Local, now: Date, silent = false) => verdictOn('needs_you', { ...person, needs_you: 'at_once' }, reachable, local, now, { silent, inMessage: true })

const markTold = (tx: Tx, accountId: AccountId, writtenAt: Date) => tx.query('update bot_notice_people set note_told = $2 where account_id = $1', [accountId, writtenAt])

async function told(tx: Tx, accountId: AccountId, person: Person, day: string, writtenAt: Date, due: readonly string[]): Promise<void> {
  await markTold(tx, accountId, writtenAt)
  if (!noteTakesOver(person)) return
  await tx.query("insert into bot_notice_told (account_id, fact, kind, at) select $1, fact, 'due', $3 from unnest($2::text[]) as fact on conflict do nothing", [accountId, due, writtenAt])
  await tx.query('delete from bot_notice_waits w using bot_entries e where e.id = w.entry_id and w.account_id = $1 and e.at <= $2', [accountId, writtenAt])
  if (person.note_at !== null && person.note_at >= MORNING) await tx.query('update bot_notice_people set morning_on = $2 where account_id = $1', [accountId, day])
}

export function createDailyNote({ platform: { db, clock, outbox, log }, isSilent, records, work, needs, dueNow, stops, reached, begun, speak, openLine, askZone }: Deps): DailyNote {
  outbox.on<Late>(NOTE_TOPIC, async ({ payload: { accountId, key, day, at, due, about } }) => {
    const read = async () => (await db.query<{ channel: string; text: string; at: Date; sent: boolean; held: string | null }>('select channel, text, at, sent_at is not null as sent, held_back as held from bot_entries where account_id = $1 and key = $2', [accountId, key])).rows[0]
    const entry = await read()
    if (!entry || entry.held || entry.channel === APP) return
    const silent = isSilent()
    if (silent && !entry.sent) {
      return db.tx(async tx => {
        await keepInApp(tx, accountId, key, clock.now())
        await markTold(tx, accountId, entry.at)
      })
    }
    const mayHaveArrived = entry.sent || ((await begun()?.(accountId, key)) ?? false)
    if (!silent && about.some(await closedAmong(records, accountId, about))) {
      return db.tx(async tx => {
        await holdBack(tx, accountId, key, 'not_readable')
        if (mayHaveArrived) await told(tx, accountId, await lockPerson(tx, accountId, clock.now()), day, entry.at, due)
        log.info('bot.note_held', { accountId, heldBack: 'not_readable' })
      })
    }
    if (!entry.sent) {
      const [zone, reachable] = await Promise.all([needs.zone(accountId), reached(accountId)])
      const held = await db.tx(async tx => {
        const now = clock.now()
        const person = await lockPerson(tx, accountId, now)
        const isLate = person.note_at !== at || noteDay(now, zoneFor(person, zone), at) !== day
        const why = person.note_at === null ? 'kind_off' : isPaused(person, now) ? 'paused' : isLate ? 'too_late' : null
        const { channel } = placeFor(person, reachable, localAt(now, zoneFor(person, zone)), now)
        if (!why && channel === APP) {
          await keepInApp(tx, accountId, key, now)
          await told(tx, accountId, person, day, entry.at, due)
          return 'in_app'
        }
        const heldBack = why ?? (channel === entry.channel ? null : 'moved')
        if (heldBack) await holdBack(tx, accountId, key, heldBack)
        if (heldBack && mayHaveArrived) await told(tx, accountId, person, day, entry.at, due)
        return heldBack
      })
      if (held) return log.info('bot.note_held', { accountId, heldBack: held })
    }
    if (!silent) await speak()?.({ accountId, key, channel: entry.channel, text: entry.text, origin: 'outside', replyTo: [], answer: null, notice: { subject: 'Your daily note', stop: () => stops.add(accountId, 'note', entry.channel) } })
    const now = await read()
    if (!now?.sent && now?.held !== MAY_HAVE_ARRIVED) return
    await db.tx(async tx => told(tx, accountId, await lockPerson(tx, accountId, clock.now()), day, entry.at, due))
  })

  return {
    async write(accountId, day, zone, slug) {
      const due = await dueNow(accountId)
      const [list, reachable] = await Promise.all([needs.list(accountId), reached(accountId)])
      const named = shownIn(list)
      const behind = await behindNeeds(records, work, accountId, named)
      await db.tx(async tx => {
        const now = clock.now()
        const person = await lockPerson(tx, accountId, now)
        const used = zoneFor(person, zone)
        if (isPaused(person, now) || person.note_at === null || noteDay(now, used, person.note_at) !== day || (person.note_on ?? '') >= day) return
        await tx.query('update bot_notice_people set note_on = $2 where account_id = $1', [accountId, day])
        const silent = isSilent()
        const last = person.note_told?.getTime() ?? now.getTime() - DAY_MS
        if (!list.some(need => isNews(need, last))) return
        const { channel } = placeFor(person, reachable, localAt(now, used), now, silent)
        const items = named.map(({ issue }) => issue)
        const key = `note:${accountId}:${day}:${person.note_at}`
        const entryId = await record(tx, accountId, {
          key, kind: 'message', author: 'legan', origin: 'outside', channel, at: now,
          text: `Legan: your daily note.\n\n${nowText(list)}${channel === APP ? '' : openLine(list, slug)}`,
          content: { files: [], ...(items.length > 0 && items.every(item => typeof item === 'string') && { items }) },
        })
        if (channel === APP) {
          await tx.query('update bot_entries set sent_at = at where id = $1 and sent_at is null', [entryId])
          if (silent) await markTold(tx, accountId, now)
          else await told(tx, accountId, person, day, now, due)
        } else await outbox.add(tx, NOTE_TOPIC, key, { accountId, key, day, at: person.note_at, due, about: named.map(({ id }) => behind(id)) } satisfies Late)
        await askZone(tx, accountId, person, zone, reachable, channel)
        log.info('bot.note_written', { accountId, channel })
      })
    },
  }
}
