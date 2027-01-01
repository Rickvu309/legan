import { AGENTS, listed } from '../../platform/agents/agentList.ts'
import type { Writer } from './carried.ts'
import { aboveQuestion, withoutMarker, withoutMarkerSoFar } from './question.ts'

export const LIVE: readonly string[] = ['queued', 'running', 'stopping']

export type StoredEvent = { seq: number; type: string; at: string; data: Record<string, unknown> }

export type Activity = {
  id: string
  runId?: string
  requestId?: string
  at: string
  type: 'prompt' | 'thought' | 'action' | 'elicitation' | 'response' | 'error'
  body?: string
  quoted?: Array<[from: number, to: number]>
  answer?: [from: number, to: number]
  by?: Writer
  action?: { tool: string; label: string; detail: string; state: 'active' | 'done' | 'failed'; folded?: { tools: Record<string, number>; failed: number } }
  signal?: 'stop' | 'lost'
  title?: string
  computer?: string
  reason?: string
  files?: string[]
  about?: 'result'
  inside?: true
  wroteAt?: string
  attach?: Array<{ fileId: string; name: string }>
  choices?: string[]
}

export type PlanItem = { text: string; state: string }

export type Folded = { activities: Activity[]; plan: PlanItem[] | null | undefined }

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

function planOf(value: unknown): PlanItem[] | null {
  if (!Array.isArray(value) || !value.length) return null
  return value.flatMap(item => (item && typeof item === 'object' ? [{ text: str((item as PlanItem).text), state: str((item as PlanItem).state) || 'pending' }] : []))
}

type Lines = { full: number; blank: number }

const breaksIn = (text: string) => text.split('\n').length - 1

function addLines(lines: Lines, text: string): Lines {
  const solid = text.trimEnd()
  if (!solid) return { full: lines.full, blank: lines.blank + breaksIn(text) }
  return { full: (lines.full || 1) + lines.blank + breaksIn(solid), blank: breaksIn(text.slice(solid.length)) }
}

const linesText = ({ full }: Lines) => (full === 1 ? '1 line' : `${full} lines`)

export const STOPPED_BODY = 'Stopped before finishing.'
export const LOST_BODY = 'Legan stopped hearing from this computer. It may have done part of the work.'

const OLD_RESTARTED = 'The runner on this computer restarted while this run was working, so the run did not finish. Run it again.'

export const restartedBody = (computer: string | null): string =>
  `${computer ? `“${computer}”` : 'The computer'} restarted while Legan was working, so this did not finish.`

export function updateStep(agent: string): string {
  const command = listed(agent)?.updateCommand
  return command ? `Run ${command} there` : 'Update it there'
}

function refusedModel(error: unknown, computer: string | null): string | null {
  if (typeof error !== 'string') return null
  const there = computer ? ` on “${computer}”` : ''
  const refused = /'([^']{1,64})' model is not supported when using Codex with a ChatGPT account/.exec(error)?.[1]
  if (refused) return `The ChatGPT account Codex uses${there} can’t run ${refused}. Pick another Codex model, or update Codex there with ${AGENTS.codex.updateCommand}.`
  const newer = /'([^']{1,64})' model requires a newer version of Codex/.exec(error)?.[1]
  return newer ? `Codex${there} is too old to run ${newer}. Update it there with ${AGENTS.codex.updateCommand}, then try again.` : null
}

export function inLeganWords<T extends { type: string } & Record<string, unknown>>(event: T, computer: string | null): T {
  const refused = event.type === 'failed' ? refusedModel(event['error'], computer) : null
  if (refused) return { ...event, error: refused }
  if (event.type !== 'failed' || (event['reason'] !== 'runner_restarted' && event['error'] !== OLD_RESTARTED)) return event
  return { ...event, reason: 'runner_restarted', error: restartedBody(computer) }
}

export type LostContact = { at: string; computer: string | null }

export type RunFold = {
  runId: string
  seq: number
  at: string | null
  activities: Activity[]
  indexById: Map<string, number>
  written: Map<string, Lines>
  plan: PlanItem[] | null | undefined
  ended: boolean
}

export const startFold = (runId: string): RunFold => ({ runId, seq: 0, at: null, activities: [], indexById: new Map(), written: new Map(), plan: undefined, ended: false })

function close(activities: Activity[], to: 'done' | 'failed') {
  for (let i = 0; i < activities.length; i++) {
    const a = activities[i]
    if (a?.action?.state === 'active') activities[i] = { ...a, action: { ...a.action, state: to } }
  }
}

function settleAsked(activities: Activity[], question: string, at: string) {
  const index = activities.findLastIndex(a => a.type === 'thought' && aboveQuestion(a.body ?? '', question) !== null)
  const said = activities[index]
  if (!said) return
  const body = aboveQuestion(said.body ?? '', question)
  activities.splice(index, 1, ...(body ? [{ ...said, type: 'response' as const, at, body }] : []))
}

function withoutMarkers(activities: readonly Activity[], live: boolean): Activity[] {
  const last = live ? activities.findLastIndex(a => a.type === 'thought') : -1
  return activities.flatMap((a, i) => {
    if (!a.body || (a.type !== 'thought' && a.type !== 'response')) return [a]
    const body = i === last ? withoutMarkerSoFar(a.body) : withoutMarker(a.body)
    if (body === a.body) return [a]
    return a.type === 'thought' && !body.trim() ? [] : [{ ...a, body }]
  })
}

export function foldMore(fold: RunFold, events: readonly StoredEvent[]): void {
  const { runId, activities, indexById, written } = fold
  const push = (item: Activity) => {
    indexById.set(item.id, activities.length)
    activities.push(item)
  }
  const end = { id: `${runId}-end`, runId }
  for (const event of events) {
    const { data, at } = event
    fold.seq = event.seq
    fold.at = at
    if (event.type === 'step') {
      const id = `${runId}:${str(data['id'])}`
      const shown = activities[indexById.get(id) ?? -1]
      if (!indexById.has(id)) push({ id, runId, at, type: 'action', action: { tool: str(data['tool']), label: str(data['label']), detail: str(data['detail']), state: 'active' } })
      else if (shown?.action?.state === 'active' && str(data['detail'])) shown.action = { ...shown.action, detail: str(data['detail']) }
    } else if (event.type === 'stepDone') {
      const id = `${runId}:${str(data['id'])}`
      const idx = indexById.get(id)
      const existing = idx === undefined ? undefined : activities[idx]
      if (idx !== undefined && existing?.action) {
        const label = str(data['label'])
        const detail = str(data['detail'])
        activities[idx] = { ...existing, action: { ...existing.action, state: data['ok'] ? 'done' : 'failed', ...(label && { label }), ...(detail && { detail }) } }
      }
    } else if (event.type === 'text') {
      const text = str(data['text'])
      const idx = data['id'] ? indexById.get(`${runId}:${str(data['id'])}`) : undefined
      const growing = idx === undefined ? undefined : activities[idx]
      if (idx !== undefined && growing?.type === 'thought') activities[idx] = { ...growing, body: text }
      else if (text.trim()) push({ id: data['id'] ? `${runId}:${str(data['id'])}` : `${runId}:t${event.seq}`, runId, at, type: 'thought', body: text })
    } else if (event.type === 'textDelta') {
      const id = `${runId}:${str(data['id'])}`
      const idx = indexById.get(id)
      const growing = idx === undefined ? undefined : activities[idx]
      if (idx === undefined) push({ id, runId, at, type: 'thought', body: str(data['text']) })
      else if (growing?.type === 'thought') activities[idx] = { ...growing, body: (growing.body ?? '') + str(data['text']) }
    } else if (event.type === 'writeDelta') {
      const id = `${runId}:${str(data['id'])}`
      const idx = indexById.get(id)
      const writing = idx === undefined ? undefined : activities[idx]
      const lines = addLines(written.get(id) ?? { full: 0, blank: 0 }, str(data['text']))
      written.set(id, lines)
      if (idx !== undefined && writing?.action?.state === 'active') activities[idx] = { ...writing, action: { ...writing.action, detail: linesText(lines) } }
    } else if (event.type === 'plan') {
      fold.plan = planOf(data['items'])
    } else if (event.type === 'done') {
      fold.ended = true
      close(activities, 'done')
      const body = str(data['text']).trim() ? str(data['text']) : 'Done.'
      const last = activities.at(-1)
      if (last?.type === 'thought' && last.body?.trim() === body.trim()) {
        activities[activities.length - 1] = { ...last, runId, type: 'response', at }
      } else {
        push({ ...end, at, type: 'response', body })
      }
    } else if (event.type === 'question') {
      fold.ended = true
      close(activities, 'done')
      settleAsked(activities, str(data['text']), at)
      const choices = Array.isArray(data['choices']) ? data['choices'].map(str).filter(Boolean) : []
      push({ ...end, at, type: 'elicitation', body: str(data['text']), ...(choices.length > 0 && { choices }) })
    } else if (event.type === 'failed') {
      fold.ended = true
      close(activities, 'failed')
      const reason = str(data['reason'])
      push({ ...end, at, type: 'error', body: str(data['error']) || 'The run failed.', ...(reason && { reason }) })
    } else if (event.type === 'stopped') {
      fold.ended = true
      close(activities, 'failed')
      push({ ...end, at, type: 'response', signal: 'stop', body: STOPPED_BODY })
    }
  }
}

export function shownFold(fold: RunFold, state: string, endedAt: string | null, lost: LostContact | null = null): Folded {
  const shown = withoutMarkers(fold.activities, !fold.ended && LIVE.includes(state))
  const activities = state === 'stopped' && shown.at(-1)?.type === 'elicitation' ? shown.map(a => (a.type === 'response' ? { ...a, type: 'thought' as const } : a)) : shown
  const end = { id: `${fold.runId}-end`, runId: fold.runId }
  if (!fold.ended && state === 'stopped') {
    close(activities, 'failed')
    activities.push({ ...end, at: endedAt ?? fold.at ?? '', type: 'response', signal: 'stop', body: STOPPED_BODY })
  }
  if (!fold.ended && state === 'lost' && lost) {
    close(activities, 'failed')
    const title = `Lost contact with ${lost.computer ? `“${lost.computer}”` : 'the computer'}`
    activities.push({ ...end, at: lost.at, type: 'error', signal: 'lost', ...(lost.computer && { computer: lost.computer }), title, body: LOST_BODY })
  }
  return { activities, plan: fold.plan }
}

export function foldRun(runId: string, state: string, endedAt: string | null, events: readonly StoredEvent[], lost: LostContact | null = null): Folded {
  const fold = startFold(runId)
  foldMore(fold, events)
  return shownFold(fold, state, endedAt, lost)
}

function between(steps: readonly Activity[], later: readonly Activity[]): Activity[] {
  const placed = [...steps]
  for (const message of later) {
    const next = placed.findIndex(step => !step.inside && step.at > message.at)
    placed.splice(next < 0 ? placed.length : next, 0, message)
  }
  return placed
}

export function withRunActivities(current: readonly Activity[], runId: string, folded: readonly Activity[], later: readonly Activity[] = []): Activity[] {
  return [...current.filter(a => a.runId !== runId || (a.type === 'prompt' && !a.inside)), ...between(folded, later), ...current.filter(a => a.runId === runId && a.about === 'result')]
}
