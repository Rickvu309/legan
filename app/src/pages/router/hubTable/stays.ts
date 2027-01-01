import type { OnTimes, Silence } from '../../../../../shared/index.ts'
import { capital } from '../../../lib/hubs/hubs.ts'
import { whenText } from '../../../lib/when.ts'
import type { HubView } from '../hubFacts.ts'
import { staysOnRows, withSleep, type Asked, type Known as StaysOnComputer, type StaysOnId, type StaysOnNow, type StaysOnRow } from '../staysOn.ts'
import { lastingOf, onFor, spanText, type Week } from './onWeek.ts'
import { isToday, shortName } from './tableFacts.ts'

export type Stay = { id: StaysOnId | 'week' | 'unknown'; ok: boolean | null; name: string; says: string; lines: readonly string[]; week: Week | null; act: Pick<StaysOnRow, 'fix' | 'action' | 'going' | 'problem' | 'command'> | null }

export type Standing = { on: boolean; title: string; short: string | null; status: string; more: string | null; since: string | null; gone: string | null; text: string | null }

const LINE = 'Last seven days'

const ofComputer = (name: string, says: string): string => `${name} ${says.startsWith('Sleeps') ? '' : 'was '}${says.charAt(0).toLowerCase()}${says.slice(1)}`

const SHORT: Record<StaysOnId, string> = { sleep: 'sleep', restart: 'after a restart', power: 'power', signIn: 'Tailscale sign-in' }

const BY_SLEEP: ReadonlySet<Silence> = new Set(['asleep', 'not_heard'])

const LIKELY = 'Why it probably went off'

const plain = ({ id, state, label, says, lines, fix, action, going, problem, command }: StaysOnRow): Stay =>
  ({ id, ok: state === 'yes' ? true : state === 'no' ? false : null, name: label, says, lines, week: null, act: { fix, action, going, problem, command } })

export type StaysAsk = { holder: StaysOnComputer; times: OnTimes | null; facts: StaysOnNow | null; asked: Asked; state: HubView['state']; need: string | null; now: Date }

export function staysOf({ holder, times, facts: known, asked, state, need, now }: StaysAsk): Stay[] {
  const computer = { ...holder, name: shortName(holder.name) }
  const lasting = times && lastingOf(times, computer.name, now)
  const week: Stay[] = lasting ? [{ id: 'week', ok: lasting.isNew || lasting.good ? null : false, name: lasting.isNew ? 'Its first day with Legan' : state === 'online' ? lasting.week.says : ofComputer(computer.name, lasting.week.says), says: LINE, lines: [], week: lasting.week, act: null }] : []
  if (!known) return week
  const facts = withSleep(known, lasting ? lasting.sleptAt : known.sleptAt)
  const rows = staysOnRows(facts, computer, now, asked).map(plain)
  const isLikely = state === 'offline' && facts.sleep.why === 'idle' && BY_SLEEP.has(times?.computer.at(-1)?.ended ?? 'not_heard')
  const said = rows.map((row): Stay => row.id === 'signIn' && need ? { ...row, ok: false, name: 'Tailscale sign-in', says: `${need}. See the top of this page.`, lines: [], act: null }
    : row.id === 'sleep' ? { ...row, ...(isLikely && { says: LIKELY }), week: facts.sleptAt && lasting ? lasting.week : null } : row)
  const same = said.filter(({ ok, says, lines, act }) => ok === null && !lines.length && !act?.command && says === said.find(one => one.ok === null && one.id !== 'signIn')?.says)
  const lines = same.length < 2 ? said : [...said.filter(row => !same.includes(row)), { ...same[0]!, id: 'unknown' as const, name: capital(new Intl.ListFormat('en').format(same.map(({ id }) => SHORT[id as StaysOnId]))) }]
  return [...lines, ...(facts.sleptAt ? [] : week)]
}

const pointText = (at: string, now: Date): string => isToday(at, now) ? whenText(at, { short: true, now }) : whenText(at, { mid: true, now })

function awaySince(state: HubView['state'], times: OnTimes | null, seenAt: string | null): string | null {
  const last = (state === 'off' ? times?.hub : times?.computer)?.at(-1)
  return last?.to ?? (state === 'offline' ? seenAt : null)
}

const WHY: Partial<Record<Silence, (name: string) => string>> = {
  asleep: name => `${name} went to sleep. Wake it up.`,
  restarted: name => `${name} was restarted, and Legan hasn’t heard from it since. Check that it’s on.`,
  not_running: name => `Legan stopped running on ${name}. Start it again there.`,
  no_internet: name => `${name} lost its internet connection.`,
}

const ENDED: Partial<Record<Silence, string>> = { stopped: 'It stopped unexpectedly. ', turned_off: 'It was turned off. ' }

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
