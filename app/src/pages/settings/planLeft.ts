import type { AgentAccount, PlanWindow, PlansLeft } from '../../../../shared/index.ts'
import { api, remote } from '../../lib/remote/index.ts'

export const planCalls = {
  left: async (): Promise<PlansLeft | null> => (remote() ? api().request<PlansLeft>('GET', '/machines/left') : null),
}

const ASK_AGAIN_MS = 5 * 60_000

export function followLeft(show: (left: PlansLeft | null) => void): () => void {
  let open = true
  let requested = 0
  let shown = 0
  let again: ReturnType<typeof setTimeout> | undefined
  const ask = () => {
    clearTimeout(again)
    if (document.visibilityState !== 'visible') return
    again = setTimeout(ask, ASK_AGAIN_MS)
    const request = ++requested
    planCalls.left().then(answer => {
      if (!open || request < shown) return
      shown = request
      show(answer)
    }, () => {})
  }
  ask()
  document.addEventListener('visibilitychange', ask)
  return () => {
    open = false
    clearTimeout(again)
    document.removeEventListener('visibilitychange', ask)
  }
}

const NAMES: Partial<Record<string, string>> = { five_hour: 'the five-hour window', seven_day: 'the weekly window', seven_day_opus: 'the weekly Opus window', seven_day_sonnet: 'the weekly Sonnet window', seven_day_overage_included: 'the weekly window for some models' }
const SHOWN_FIRST = Object.keys(NAMES)
const PLANS = new Set(['claude.ai', 'chatgpt', 'oauth_token'])
const MINUTES_A_DAY = 24 * 60

export const hasPlan = ({ method, address }: AgentAccount): boolean => PLANS.has(method) && !address?.custom

function nameOf(window: string): string {
  const minutes = Number(/^(\d+)_minutes$/.exec(window)?.[1])
  if (minutes && minutes % MINUTES_A_DAY === 0) return `the ${minutes / MINUTES_A_DAY}-day window`
  if (minutes && minutes % 60 === 0) return `the ${minutes / 60}-hour window`
  return NAMES[window] ?? 'another window'
}

const midnight = (at: Date): number => new Date(at).setHours(0, 0, 0, 0)

function moment(iso: string, now: Date, on = ''): string {
  const at = new Date(iso)
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const days = Math.round((midnight(at) - midnight(now)) / (MINUTES_A_DAY * 60_000))
  if (days === 0) return on ? `at ${time}` : time
  if (Math.abs(days) === 1) return `${days > 0 ? 'tomorrow' : 'yesterday'} at ${time}`
  return `${on}${at.toLocaleDateString('en-US', Math.abs(days) < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' })} at ${time}`
}

function lineOf({ window, used, resetsAt, reportedAt }: PlanWindow, now: Date): string {
  const name = nameOf(window)
  const asOf = moment(reportedAt, now)
  if (resetsAt && new Date(resetsAt) <= now) return `${name.charAt(0).toUpperCase()}${name.slice(1)} has reset since the last report. It had ${100 - used}% left as of ${asOf}.`
  return [`${100 - used}% of ${name} left.`, resetsAt && `Resets ${moment(resetsAt, now, 'on ')}.`, `As of ${asOf}.`].filter(Boolean).join(' ')
}

const rank = ({ window }: PlanWindow): number => (SHOWN_FIRST.includes(window) ? SHOWN_FIRST.indexOf(window) : SHOWN_FIRST.length)

export function leftLines(left: PlansLeft | null, source: string | null, now: Date = new Date()): string[] {
  if (!left) return []
  const windows = left.plans.find(plan => plan.source === source)?.windows ?? []
  return windows.length ? windows.toSorted((a, b) => rank(a) - rank(b)).map(window => lineOf(window, now)) : ['What is left: not reported.']
}
