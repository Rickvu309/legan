import type { BotEntry, Need } from '../../../../shared/index.ts'
import { needState } from './work.ts'

type Refused = { status?: number; code?: string; message?: string } | null | undefined

export function whyOf(error: unknown, own = 'Check your connection and try again.'): string {
  const { status, code, message } = (error as Refused) ?? {}
  if (code === 'invalid_request') return 'Reload the page, then try again.'
  return typeof status === 'number' && message ? message : own
}

export function settingNotSaved(error: unknown): string {
  const why = whyOf(error, '')
  if (!why) return 'Couldn’t save this setting'
  const isPlace = ['not_connected', 'cannot_carry'].includes((error as Refused)?.code ?? '')
  return `Couldn’t save this setting. ${why}${isPlace ? ' Choose another place.' : ''}`
}

const CHANNEL: Partial<Record<string, string>> = { telegram: 'Telegram', email: 'Email' }

const KIND_WHY: Partial<Record<string, string>> = {
  needs_you: 'You get a notice when I need an answer.',
  finished: 'You get a notice when work finishes.',
  failed: 'You get a notice when work fails.',
  due: 'You get a notice when something is due soon.',
}

const HELD: Partial<Record<string, string>> = {
  kind_off: 'you turned off these notices',
  not_connected: 'it isn’t connected',
  mail_not_ready: 'mail isn’t ready yet',
  morning_only: 'it comes in the morning',
  paused: 'notices are paused',
  quiet_hours: 'quiet hours',
  daily_limit: 'the daily limit is reached',
  no_longer_true: 'it was no longer true',
  moved: 'you chose another place for notices',
  too_late: 'it was too late',
  refused: 'it wasn’t accepted',
  not_readable: 'I can’t open what it was about',
}

const DAY_MS = 86_400_000
const startOf = (at: Date): number => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()

export const channelName = (channel: string): string | null => CHANNEL[channel] ?? null

export const noticeWhy = (entry: Pick<BotEntry, 'subkind'>): string | null => KIND_WHY[entry.subkind ?? ''] ?? null

export function heldWhy({ heldBack, channel }: Pick<BotEntry, 'heldBack' | 'channel'>): string | null {
  if (!heldBack) return null
  const name = channelName(channel)
  if (heldBack === 'lost_contact') return `This may not have ${name ? `reached ${name}` : 'arrived'}: I lost contact while sending.`
  const why = HELD[heldBack]
  return `Not sent${name ? ` to ${name}` : ''}${why ? `: ${why}` : ''}.`
}

export const timeOf = (at: string): string => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

export function dayOf(value: string, now: Date): string {
  const at = new Date(value)
  const days = Math.round((startOf(now) - startOf(at)) / DAY_MS)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days > 1 && days < 7) return at.toLocaleDateString('en-US', { weekday: 'long' })
  return dateOf(value, now)
}

export function sinceDay(value: string, now: Date): string {
  const day = dayOf(value, now)
  return day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day
}

export function localDay(value: string): string {
  const at = new Date(value)
  return [String(at.getFullYear()).padStart(4, '0'), ...[at.getMonth() + 1, at.getDate()].map(part => String(part).padStart(2, '0'))].join('-')
}

export const dateOf = (value: string, now: Date): string => {
  const at = new Date(value)
  return at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
}

export const pausedUntil = (at: string): string => `Until ${new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`

export const placeOf = (zone: string): string => (zone.split('/').at(-1) ?? zone).replaceAll('_', ' ')

export const sameDay = (a: string, b: string): boolean => startOf(new Date(a)) === startOf(new Date(b))

export function recapOf(last: string, needs: readonly Pick<Need, 'reason' | 'since'>[], now: Date): string | null {
  const finished = needs.filter(need => need.reason === 'finished' && need.since > last).length
  const waiting = needs.filter(need => needState(need.reason) === 'Needs you').length
  const parts = [finished > 0 && `${finished} finished`, waiting > 0 && `${waiting} ${waiting === 1 ? 'needs' : 'need'} you`].filter(Boolean)
  return parts.length ? `Since ${sinceDay(last, now)}: ${parts.join(', ')}.` : null
}

const ASKS = 'LEGAN_ASKS:'
const MARK = new RegExp(`(\\*\\*|__|\`)?${ASKS}\\1[ \\t]*`, 'g')

function unmarked(text: string): string {
  const start = text.lastIndexOf('\n') + 1
  const last = text.slice(start).replace(/^\s*(\*\*|__|`)?/, '')
  return last && ASKS.startsWith(last) ? text.slice(0, start) : text.replace(MARK, '')
}

export function written(events: readonly { [field: string]: unknown }[]): string {
  let at: unknown = null
  let text = ''
  for (const event of events) {
    const said = event['text']
    if (typeof said !== 'string') continue
    if (event['type'] === 'textDelta') {
      text = at === event['id'] ? text + said : said
      at = event['id']
    } else if (event['type'] === 'text' && said.trim()) {
      text = said
      at = event['id']
    }
  }
  return unmarked(text)
}
