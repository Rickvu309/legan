import type { Need } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'
import type { Kind } from './controls.ts'
import { localAt } from './day.ts'
import { MOST_SHOWN, moreInLegan } from './needs.ts'
import { safeTitle } from './words.ts'

const DAY_MS = 24 * 60 * 60_000

export type Told = { kind: Kind; need: Need; hidden: boolean }

const nameOf = (need: Need): string => `${need.key ? `${need.key} ` : ''}${safeTitle(need.title)}`

type Due = { day: string; said: 'today' | 'yesterday' | null; date: string }

function dueOf(need: Need, now: Date, zone: string): Due {
  const { day } = localAt(new Date(need.since), zone)
  const today = localAt(now, zone).day
  const days = Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS)
  return { day, said: days <= 0 ? 'today' : days === 1 ? 'yesterday' : null, date: dateText(day, today) }
}

const dateText = (day: string, today: string): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', ...(day.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }), timeZone: 'UTC' }).format(new Date(day))

export const stoppedByPerson = (run: RunView): boolean => (run.state === 'stopped' && !run.interrupted && !run.reason) || run.lostWhile === 'stopping'

export const HAS_ENDED: ReadonlySet<RunView['state']> = new Set(['waiting_input', 'failed', 'lost', 'stopped'])

const UNFINISHED = 'did not finish'

export function reasonOf(run: RunView): string {
  if (run.state === 'waiting_input') return safeTitle(run.question ?? '')
  return run.state === 'lost' || stoppedByPerson(run) ? '' : safeTitle(run.error?.trim().split('\n')[0] ?? '').replace(/[.\s]+$/, '')
}

export function endedText(run: RunView): string {
  const reason = reasonOf(run)
  if (run.state === 'waiting_input') return `has stopped and has a question${reason ? `: “${reason}”` : '.'}`
  if (stoppedByPerson(run)) return 'was stopped by the person.'
  const ended = run.work?.action === 'deliver' ? 'was not delivered' : UNFINISHED
  return `${ended}${run.state === 'lost' ? ', because I lost contact with its computer' : reason && `: ${reason}`}${/[?!…]$/.test(reason) ? '' : '.'}`
}

export function noticeText(kind: Kind, need: Need, run: RunView): string {
  const name = nameOf(need)
  if (kind === 'finished') return `${name} is finished.`
  if (kind === 'failed' || run.state === 'waiting_input') return `${name} ${endedText(run)}`
  if (run.state === 'queued') return `${name} can’t start yet. ${need.step}.`
  return `${name} needs you. ${need.step}.`
}

const HIDDEN = 'Work on one of your issues'

export const hiddenText = (kind: Kind): string => `${kind === 'due' ? 'One of your issues is due' : `${HIDDEN} ${kind === 'finished' ? 'is finished' : kind === 'failed' ? UNFINISHED : 'needs you'}`}. Open Legan to see it.`

export function dueText(need: Need, now: Date, zone: string): string {
  const { said, date } = dueOf(need, now, zone)
  return `${nameOf(need)} ${said === 'today' ? 'is due today and' : `was due ${said ?? `on ${date}`} and is`} still open.`
}

export function replyHint(state: RunView['state'], starter: boolean): string {
  if (state === 'waiting_input') return starter ? ' Reply here with your answer.' : ' This waits for an answer from the person who started the work.'
  return starter && (state === 'failed' || state === 'lost' || state === 'stopped') ? ' Reply to try again.' : ''
}

export const ZONE_TEXT = 'I don’t know your time zone, so quiet hours and your daily messages go by UTC. You can choose yours in the Bot settings in Legan.'

export const MESSAGE_SUBJECT = { morning: 'Your morning message', evening: 'The rest of today’s notices' }

function groupsOf(told: readonly Told[], now: Date, zone: string): Array<[string, readonly Told[]]> {
  const named = told.filter(one => !one.hidden)
  const due = [...Map.groupBy(named.filter(one => one.kind === 'due'), one => dueOf(one.need, now, zone).day)].toSorted(([a], [b]) => b.localeCompare(a)).map(([, list]) => ({ list, ...dueOf(list[0]!.need, now, zone) }))
  return [
    ...due.map(({ list, said, date }): [string, Told[]] => [`Due ${said ?? date}`, list]),
    ['Needs you', named.filter(one => one.kind === 'needs_you')],
    ['Failed', named.filter(one => one.kind === 'failed')],
    ['Finished', named.filter(one => one.kind === 'finished')],
  ]
}

export function itemsIn(told: readonly Told[], now: Date, zone: string): string[] | null {
  const items = groupsOf(told, now, zone).flatMap(([, list]) => list.slice(0, MOST_SHOWN).map(({ need }) => need.issue))
  return items.every(item => typeof item === 'string') ? items : null
}

export function messageText(at: 'morning' | 'evening', told: readonly Told[], now: Date, zone: string): string {
  const parts = groupsOf(told, now, zone).flatMap(([heading, list]) => {
    const lines = list.slice(0, MOST_SHOWN).map(({ need }) => `• ${nameOf(need)}`)
    return lines.length ? [[heading, ...lines, ...(list.length > MOST_SHOWN ? [`and ${list.length - MOST_SHOWN} more`] : [])].join('\n')] : []
  })
  const hidden = told.filter(one => one.hidden).length
  return [at === 'morning' ? 'Legan: your morning message.' : 'Legan: the rest of today’s notices.', ...parts, ...(hidden ? [moreInLegan(hidden)] : [])].join('\n\n')
}
