export type StoredEvent = { seq: number; type: string; at: string; data: Record<string, unknown> }

export type Activity = {
  id: string
  runId?: string
  requestId?: string
  at: string
  type: 'prompt' | 'thought' | 'action' | 'elicitation' | 'response' | 'error'
  body?: string
  action?: { tool: string; label: string; detail: string; state: 'active' | 'done' | 'failed' }
  signal?: 'stop' | 'lost'
  title?: string
  computer?: string
  reason?: string
  files?: string[]
}

export type PlanItem = { text: string; state: string }

export type Folded = { activities: Activity[]; plan: PlanItem[] | null | undefined }

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

function planOf(value: unknown): PlanItem[] | null {
  if (!Array.isArray(value) || !value.length) return null
  return value.flatMap(item => (item && typeof item === 'object' ? [{ text: str((item as PlanItem).text), state: str((item as PlanItem).state) || 'pending' }] : []))
}

function linesOf(text: string): string {
  const n = text.trimEnd() ? text.trimEnd().split('\n').length : 0
  return n === 1 ? '1 line' : `${n} lines`
}

export const STOPPED_BODY = 'Stopped before finishing.'
export const LOST_BODY = 'Legan stopped hearing from this computer. It may have done part of the work.'

const OLD_RESTARTED = 'The runner on this computer restarted while this run was working, so the run did not finish. Run it again.'

export const restartedBody = (computer: string | null): string =>
  `${computer ? `“${computer}”` : 'The computer'} restarted while Legan was working, so this did not finish.`

export function inLeganWords<T extends { type: string } & Record<string, unknown>>(event: T, computer: string | null): T {
  if (event.type !== 'failed' || (event['reason'] !== 'runner_restarted' && event['error'] !== OLD_RESTARTED)) return event
  return { ...event, reason: 'runner_restarted', error: restartedBody(computer) }
}

export type LostContact = { at: string; computer: string | null }

export function foldRun(runId: string, state: string, endedAt: string | null, events: readonly StoredEvent[], lost: LostContact | null = null): Folded {
  const activities: Activity[] = []
  const indexById = new Map<string, number>()
  const written = new Map<string, string>()
  let plan: PlanItem[] | null | undefined
  let ended = false
  const push = (item: Activity) => {
    indexById.set(item.id, activities.length)
    activities.push(item)
  }
  const close = (to: 'done' | 'failed') => {
    for (let i = 0; i < activities.length; i++) {
      const a = activities[i]
      if (a?.action?.state === 'active') activities[i] = { ...a, action: { ...a.action, state: to } }
    }
  }
  const end = { id: `${runId}-end`, runId }
  for (const event of events) {
    const { data, at } = event
    if (event.type === 'step') {
      const id = `${runId}:${str(data['id'])}`
      if (!indexById.has(id)) {
        push({ id, runId, at, type: 'action', action: { tool: str(data['tool']), label: str(data['label']), detail: str(data['detail']), state: 'active' } })
      }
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
      written.set(id, (written.get(id) ?? '') + str(data['text']))
      if (idx !== undefined && writing?.action?.state === 'active') activities[idx] = { ...writing, action: { ...writing.action, detail: linesOf(written.get(id) ?? '') } }
    } else if (event.type === 'plan') {
      plan = planOf(data['items'])
    } else if (event.type === 'done') {
      ended = true
      close('done')
      const body = str(data['text']).trim() ? str(data['text']) : 'Done.'
      const last = activities.at(-1)
      if (last?.type === 'thought' && last.body?.trim() === body.trim()) {
        activities[activities.length - 1] = { ...last, runId, type: 'response', at }
      } else {
        push({ ...end, at, type: 'response', body })
      }
    } else if (event.type === 'question') {
      ended = true
      close('done')
      push({ ...end, at, type: 'elicitation', body: str(data['text']) })
    } else if (event.type === 'failed') {
      ended = true
      close('failed')
      const reason = str(data['reason'])
      push({ ...end, at, type: 'error', body: str(data['error']) || 'The run failed.', ...(reason && { reason }) })
    } else if (event.type === 'stopped') {
      ended = true
      close('failed')
      push({ ...end, at, type: 'response', signal: 'stop', body: STOPPED_BODY })
    }
  }
  if (!ended && state === 'stopped') {
    close('failed')
    push({ ...end, at: endedAt ?? events.at(-1)?.at ?? '', type: 'response', signal: 'stop', body: STOPPED_BODY })
  }
  if (!ended && state === 'lost' && lost) {
    close('failed')
    const title = `Lost contact with ${lost.computer ? `“${lost.computer}”` : 'the computer'}`
    push({ ...end, at: lost.at, type: 'error', signal: 'lost', ...(lost.computer && { computer: lost.computer }), title, body: LOST_BODY })
  }
  return { activities, plan }
}

export function withRunActivities(current: readonly Activity[], runId: string, folded: readonly Activity[]): Activity[] {
  return [...current.filter(a => a.runId !== runId || a.type === 'prompt'), ...folded]
}
