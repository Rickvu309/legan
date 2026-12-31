import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { NeedsHandle } from '../needs/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import { destinationOf, isPaused, lockPerson, quietOf, sentToday, zoneFor, type Person, type Reached } from './controls.ts'
import { DAY_MINUTES, EVENING, inQuiet, localAt } from './day.ts'
import { endsItsSend, type DropRest } from './ending.ts'
import { APP, holdBack, keepInApp, reword, type RecordEntry } from './entries.ts'
import type { Reach } from './notices.ts'
import type { Stops } from './stops.ts'
import type { Speak, Voice } from './voice.ts'
import { safeTitle } from './words.ts'

const TOPIC = 'bot.hub_off'
const LOOK_EVERY_MS = 60_000
const DAY_MS = DAY_MINUTES * 60_000
const NIGHT_ENDS = 6 * 60

type OffHub = Awaited<ReturnType<MachinesHandle['hubsOff']['list']>>[number]
type Send = { accountId: AccountId; workspace: AccountId; key: string; stretch: Pick<OffHub, 'machineId' | 'startedAt' | 'since'>; open: string | null }

type Deps = {
  platform: Platform
  identity: Pick<IdentityHandle, 'account'>
  record: RecordEntry
  voice: Voice
  hubs: MachinesHandle['hubsOff']
  work: Pick<RunsHandle, 'waitingForHub'>
  needs: Pick<NeedsHandle, 'zone'>
  stops: Pick<Stops, 'add'>
  reach(): Reach | null
  speak(): Speak | null
  dropRest(): DropRest | null
}

function sinceText(since: Date, now: Date, zone: string | null): string {
  const used = zone ?? 'UTC'
  const [from, today, yesterday] = [localAt(since, used), localAt(now, used), localAt(new Date(now.getTime() - DAY_MS), used)]
  const time = `${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: used }).format(since)}${zone ? '' : ' UTC'}`
  if (from.day === today.day) return time
  if (from.day === yesterday.day) return `yesterday at ${time}`
  return `${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: used }).format(since)} at ${time}`
}

function habitText({ habit, since }: Pick<OffHub, 'habit' | 'since'>, zone: string | null): string {
  if (!habit) return ''
  const { minute } = localAt(new Date(since), zone ?? 'UTC')
  const when = zone && (minute >= EVENING || minute < NIGHT_ENDS) ? 'at night' : 'at this time every day'
  return ` It ${habit === 'asleep' ? 'sleeps' : 'is off'} ${when}. Open its page to fix that. Legan writes about this again only after a day without it.`
}

export function hubOffText(hub: Pick<OffHub, 'name' | 'since' | 'habit' | 'computerIsOn'>, jobs: number, now: Date, zone: string | null): string {
  const waits = jobs ? ` ${jobs === 1 ? '1 job waits' : `${jobs} jobs wait`} for it.` : ''
  const why = hub.computerIsOn && !hub.habit ? ' The computer is on, but the hub isn’t running.' : ''
  return `Your hub on ${safeTitle(hub.name)} has been off since ${sinceText(new Date(hub.since), now, zone)}.${why}${waits}${habitText(hub, zone)}`
}

function whereTo(person: Person, reached: Reached, silent: boolean): string {
  if (silent) return APP
  const chosen = destinationOf(person, reached)
  const channel = chosen === APP && person.destination !== APP && reached['email']?.connected ? 'email' : chosen
  return reached[channel]?.carriesNotices ? channel : APP
}

export function createHubOff({ platform, identity, record, voice, hubs, work, needs, stops, reach, speak, dropRest }: Deps): { look(): Promise<void> } {
  const { db, clock, outbox, log, config } = platform

  const reached = async (accountId: AccountId): Promise<Reached> => (await reach()?.(accountId)) ?? {}

  async function placeNow(tx: Tx, accountId: AccountId, reachable: Reached, workspace: string | null) {
    const now = clock.now()
    const person = await lockPerson(tx, accountId, now)
    const local = localAt(now, zoneFor(person, workspace))
    const channel = whereTo(person, reachable, !config.bot.notices)
    const waits = channel !== APP && (isPaused(person, now) || inQuiet(quietOf(person), local.minute))
    return { now, person, local, channel, waits, zone: person.zone ?? workspace }
  }

  async function tell(hub: OffHub): Promise<void> {
    const { person: accountId } = hub
    const [account, place, reachable, workspace, jobs] = await Promise.all([identity.account(accountId), identity.account(hub.accountId), reached(accountId), needs.zone(accountId), work.waitingForHub(hub.accountId, hub.machineId)])
    if (!account) return
    const slug = place?.workspace?.slug
    const open = slug ? `${config.taskOrigin}/${slug}/router/hub/${encodeURIComponent(hub.machineId)}` : null
    await db.tx(async tx => {
      const { now, person, local, channel, waits, zone } = await placeNow(tx, accountId, reachable, workspace)
      if (!person.hub_off || waits || (channel !== APP && sentToday(person, local.day) >= person.daily_limit) || !(await hubs.told(tx, hub))) return
      const key = `hub_off:${hub.machineId}:${Date.parse(hub.since)}`
      const text = hubOffText(hub, jobs, now, zone)
      if (channel === APP) {
        await voice.say(tx, accountId, { key, channel, text: open ? `${text}\n\nOpen it: ${open}` : text, origin: 'outside', ownOnly: true })
      } else {
        await record(tx, accountId, { key, kind: 'message', author: 'legan', origin: 'outside', channel, text, content: { files: [] }, ownOnly: true, at: now })
        await tx.query('update bot_notice_people set sent_on = $2, sent = $3 where account_id = $1', [accountId, local.day, sentToday(person, local.day) + 1])
        const { machineId, startedAt, since } = hub
        await outbox.add(tx, TOPIC, key, { accountId, workspace: hub.accountId, key, stretch: { machineId, startedAt, since }, open } satisfies Send)
      }
      log.info('bot.hub_off_told', { accountId, machineId: hub.machineId, channel, habit: hub.habit })
    })
  }

  outbox.on<Send>(TOPIC, endsItsSend(async ({ payload: { accountId, workspace: place, key, stretch, open } }) => {
    const { rows: [entry] } = await db.query<{ channel: string }>("select channel from bot_entries where account_id = $1 and key = $2 and held_back is null and refs = '{}' and channel <> $3", [accountId, key, APP])
    if (!entry || !(await identity.account(accountId))) return
    const [reachable, workspace, jobs] = await Promise.all([reached(accountId), needs.zone(accountId), work.waitingForHub(place, stretch.machineId)])
    const goes = await db.tx(async tx => {
      const { now, person, channel, waits, zone } = await placeNow(tx, accountId, reachable, workspace)
      if (!person.hub_off) return void (await holdBack(tx, accountId, key, 'kind_off'))
      const hub = await hubs.check(tx, stretch)
      if (hub === 'wait') return hub
      if (!hub) {
        await holdBack(tx, accountId, key, 'no_longer_true')
        return void (await hubs.notTold(tx, stretch))
      }
      const text = hubOffText(hub, jobs, now, zone)
      await reword(tx, accountId, key, text, now)
      if (channel === entry.channel && !waits) return { text, name: safeTitle(hub.name) }
      return void (await keepInApp(tx, accountId, key, now))
    })
    if (goes === 'wait') throw Object.assign(new Error('Legan can’t say yet whether this hub is off. It looks again in a minute.'), { notDueMs: LOOK_EVERY_MS })
    if (goes) await speak()?.({ accountId, key, channel: entry.channel, text: goes.text, origin: 'outside', replyTo: [], answer: null, open, notice: { subject: `Your hub on ${goes.name} is off`, stop: () => stops.add(accountId, 'hub', entry.channel) } })
  }, ({ key }) => [key], dropRest))

  let looking = false
  async function look(): Promise<void> {
    if (looking) return
    looking = true
    try {
      for (const hub of await hubs.list()) await tell(hub).catch((error: unknown) => log.warn('bot.hub_off_failed', { machineId: hub.machineId, error }))
    } finally {
      looking = false
    }
  }
  platform.every(LOOK_EVERY_MS, look)

  return { look }
}
