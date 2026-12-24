import type { Need } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'
import type { Kind } from './controls.ts'
import { safeTitle } from './words.ts'

const DAY_MS = 24 * 60 * 60_000
const MOST_SHOWN = 8

export type Told = { kind: Kind; need: Need }

const nameOf = (need: Need): string => `${need.key ? `${need.key} ` : ''}${safeTitle(need.title)}`

const isToday = (need: Need, now: Date): boolean => now.getTime() - Date.parse(need.since) < DAY_MS

function because(run: RunView): string {
  if (run.state === 'lost') return ', because I lost contact with its computer'
  const error = safeTitle(run.error?.trim().split('\n')[0] ?? '').replace(/[.\s]+$/, '')
  return error ? `: ${error}` : ''
}

export function noticeText(kind: Kind, need: Need, run: RunView): string {
  const name = nameOf(need)
  if (kind === 'finished') return `${name} is finished.`
  if (kind === 'failed') return `${name} ${run.work?.action === 'deliver' ? 'was not delivered' : 'did not finish'}${because(run)}.`
  if (run.state === 'queued') return `${name} can’t start yet. ${need.step}.`
  if (run.state === 'waiting_input') return `${name} has stopped and has a question${run.question ? `: “${safeTitle(run.question)}”` : '.'}`
  return `${name} needs you. ${need.step}.`
}

export const dueText = (need: Need, now: Date): string => `${nameOf(need)} ${isToday(need, now) ? 'is due today and still open' : 'was due yesterday and is still open'}.`

export const replyHint = (state: RunView['state']): string => (state === 'waiting_input' ? ' Reply here with your answer.' : state === 'failed' || state === 'lost' || state === 'stopped' ? ' Reply to try again.' : '')

export const ZONE_TEXT = 'I don’t know your time zone, so quiet hours and the morning message go by UTC. You can choose yours in the Bot settings in Legan.'

export const MESSAGE_SUBJECT = { morning: 'Your morning message', evening: 'The rest of today’s notices' }

const groupsOf = (told: readonly Told[], now: Date): Array<[string, readonly Told[]]> => [
  ['Due today', told.filter(one => one.kind === 'due' && isToday(one.need, now))],
  ['Due yesterday', told.filter(one => one.kind === 'due' && !isToday(one.need, now))],
  ['Needs you', told.filter(one => one.kind === 'needs_you')],
  ['Failed', told.filter(one => one.kind === 'failed')],
  ['Finished', told.filter(one => one.kind === 'finished')],
]

export function itemsIn(told: readonly Told[], now: Date): string[] | null {
  const items = groupsOf(told, now).flatMap(([, list]) => list.slice(0, MOST_SHOWN).map(({ need }) => need.issue))
  return items.every(item => typeof item === 'string') ? items : null
}

export function messageText(at: 'morning' | 'evening', told: readonly Told[], now: Date): string {
  const parts = groupsOf(told, now).flatMap(([heading, list]) => {
    const lines = list.slice(0, MOST_SHOWN).map(({ need }) => `• ${nameOf(need)}`)
    return lines.length ? [[heading, ...lines, ...(list.length > MOST_SHOWN ? [`and ${list.length - MOST_SHOWN} more`] : [])].join('\n')] : []
  })
  return [at === 'morning' ? 'Legan: your morning message.' : 'Legan: the rest of today’s notices.', ...parts].join('\n\n')
}
