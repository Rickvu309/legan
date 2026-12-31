import type { OnTimes, Silence, TailscaleSignInEnd } from '../../../../../shared/index.ts'
import { whenText } from '../../../lib/when.ts'
import type { HubView } from '../hubFacts.ts'
import { lastingOf, onFor, spanText, type Week } from './onWeek.ts'
import { isToday, shortName } from './tableFacts.ts'

export type Stay = { id: 'week' | 'sign_in'; ok: boolean | null; name: string; says: string; week: Week | null }

export type Standing = { on: boolean; title: string; short: string | null; status: string; more: string | null; since: string | null; gone: string | null; text: string | null }

const LINE = 'The last seven days'

const ofComputer = (name: string, says: string): string => `${name} ${says.startsWith('Sleeps') ? '' : 'was '}${says.charAt(0).toLowerCase()}${says.slice(1)}`

export function staysOf({ name, state }: Pick<HubView, 'name' | 'state'>, times: OnTimes | null, signIn: TailscaleSignInEnd | null | undefined, now: Date): Stay[] {
  const lasting = times && lastingOf(times, shortName(name), now)
  const stays: Stay[] = []
  if (lasting) stays.push({ id: 'week', ok: lasting.week.says === 'New here' ? null : lasting.good, name: lasting.week.says === 'New here' ? 'Its first day with Legan' : state === 'online' ? lasting.week.says : ofComputer(shortName(name), lasting.week.says), says: LINE, week: lasting.week })
  if (signIn) {
    const { endsAt } = signIn
    const over = endsAt !== null && Date.parse(endsAt) <= now.getTime()
    stays.push({ id: 'sign_in', ok: endsAt === null, name: 'Tailscale sign-in', says: endsAt === null ? 'Doesn’t end' : `${over ? 'Ended' : 'Ends'} ${dayText(endsAt, now)}`, week: null })
  }
  return stays
}

function dayText(at: string, now: Date): string {
  const day = whenText(at, { day: true, mid: true, now })
  return /^[A-Z]/.test(day) ? `on ${day}` : day
}

const pointText = (at: string, now: Date): string => isToday(at, now) ? whenText(at, { short: true, now }) : whenText(at, { mid: true, now })

function awaySince(state: HubView['state'], times: OnTimes | null, seenAt: string | null): string | null {
  const last = (state === 'off' ? times?.hub : times?.computer)?.at(-1)
  return last?.to ?? (state === 'offline' ? seenAt : null)
}

const WHY: Partial<Record<Silence, (name: string) => string>> = {
  asleep: name => `${name} went to sleep. Wake it.`,
  restarted: name => `${name} was restarted, and Legan hasn’t heard from it since. Check it there.`,
  not_running: name => `Legan stopped running on ${name}. Start it again there.`,
  no_internet: name => `${name} lost its internet connection.`,
}

const ENDED: Partial<Record<Silence, string>> = { stopped: 'It stopped by itself. ', turned_off: 'It was turned off. ' }

function whyAway(name: string, times: OnTimes | null, since: string | null): string {
  const ended = times?.computer.at(-1)?.ended
  const known = ended && WHY[ended]
  return known ? known(name) : `Legan hasn’t heard from ${name} ${since ? 'since then' : 'yet'}. It may be asleep, off or without internet, so check it there.`
}

export function standingOf({ name, state }: HubView, times: OnTimes | null, seenAt: string | null, waiting: number, now: Date): Standing {
  if (state === 'online') return { on: true, title: name, short: null, status: 'On', more: times && onFor(times.hub, now), since: null, gone: null, text: null }
  const since = awaySince(state, times, seenAt)
  const says = since ? `Since ${pointText(since, now)}` : state === 'off' ? 'Off' : 'Not seen yet'
  const ended = times?.hub.at(-1)?.ended
  const wait = waiting ? ` ${waiting === 1 ? '1 job waits' : `${waiting} jobs wait`} for it.` : ''
  return {
    on: false, status: says, more: since ? spanText(now.getTime() - Date.parse(since)) : null,
    title: state === 'off' ? `The hub on ${name} is off` : `${name} is offline`, short: state === 'off' ? 'The hub is off' : 'The hub is offline',
    since: since ? `Off since ${pointText(since, now)}` : 'Off', gone: since && pointText(since, now),
    text: state === 'off' ? `${(ended && ENDED[ended]) ?? ''}Until it’s on again, your other computers can’t use its AI accounts.${wait}`
      : `${whyAway(name, times, since)} Your other computers can’t count on its AI accounts until it’s back.${wait}`,
  }
}
