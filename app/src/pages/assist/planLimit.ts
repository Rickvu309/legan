import { can } from '../../lib/agent/computer.ts'
import type { AgentId, PlanLimit } from '../../../../shared/index.ts'
import { dayAt } from './time.ts'

const WINDOWS: Partial<Record<string, string>> = { five_hour: 'five-hour ', seven_day: 'weekly ', seven_day_opus: 'weekly Opus ', seven_day_sonnet: 'weekly Sonnet ' }

export const limitTitle = (limit: PlanLimit | undefined): string => `Stopped at your plan’s ${WINDOWS[limit?.window ?? ''] ?? ''}limit`

export function resetLine(limit: PlanLimit | undefined, now: Date = new Date(), agent?: AgentId): string | null {
  const at = new Date(limit?.resetsAt ?? NaN)
  if (Number.isNaN(at.getTime())) return agent && !can(agent, 'planShare') ? 'Legan doesn’t know when it ends.' : null
  if (at <= now) return `It was due to reset ${dayAt(at, now)}.`
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return `It resets at ${time}.`
  if (days === 1) return `It resets tomorrow at ${time}.`
  return `It resets on ${at.toLocaleDateString('en-US', days < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' })} at ${time}.`
}
