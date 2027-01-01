import type { Activity } from './fold.ts'

export const SESSION_BYTES = 700_000

const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'file_change'])
const KEPT_CHARS = 2000
const SHORTENED = '\n\n_This text is shortened here, because the conversation is very long._'
const LINE_BYTES = 400

const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value)) + 1

const finished = (a: Activity): boolean => a.type === 'action' && a.action?.state !== 'active'
const lookedUp = (a: Activity): boolean => finished(a) && a.action?.state === 'done' && !WRITES.has(a.action.tool)
const long = (a: Activity): boolean => (a.body?.length ?? 0) > KEPT_CHARS + SHORTENED.length

function earlierSteps(runId: string, steps: readonly Activity[]): Activity {
  const folded: Record<string, number> = {}
  for (const { action } of steps) {
    const tool = action?.tool ?? ''
    folded[tool] = (folded[tool] ?? 0) + 1
  }
  const failed = steps.filter(a => a.action?.state === 'failed').length
  const label = `${steps.length.toLocaleString('en-US')} earlier step${steps.length === 1 ? '' : 's'}`
  return { id: `${runId}:earlier`, runId, at: steps[0]?.at ?? '', type: 'action', action: { tool: '', label, detail: '', state: 'done', folded: { tools: folded, failed } } }
}

export function sessionForWrite(activities: readonly Activity[]) {
  const stored = JSON.stringify(activities)
  const fits = stored.length <= SESSION_BYTES && Buffer.byteLength(stored) <= SESSION_BYTES
  return { stored, shown: fits ? [...activities] : fitSession(activities) }
}

export function fitSession(activities: readonly Activity[], maxBytes: number = SESSION_BYTES): Activity[] {
  const list: Array<Activity | null> = [...activities]
  const sizes = activities.map(bytesOf)
  let total = sizes.reduce((sum, bytes) => sum + bytes, 1)
  const dropped = new Map<string, Array<{ at: number; step: Activity }>>()

  const each = (may: (a: Activity) => boolean, make: (a: Activity, at: number) => Activity | null) => {
    for (let at = 0; at < list.length && total > maxBytes; at++) {
      const activity = list[at]
      if (!activity || !may(activity)) continue
      const next = make(activity, at)
      const bytes = next ? bytesOf(next) : 0
      total += bytes - (sizes[at] ?? 0)
      sizes[at] = bytes
      list[at] = next
    }
  }
  const drop = (step: Activity, at: number): null => {
    const runId = step.runId ?? ''
    const steps = dropped.get(runId)
    if (steps) steps.push({ at, step })
    else {
      dropped.set(runId, [{ at, step }])
      total += LINE_BYTES
    }
    return null
  }

  each(lookedUp, drop)
  each(finished, drop)
  each(long, a => ({ ...a, body: (a.body ?? '').slice(0, KEPT_CHARS).replace(/[\uD800-\uDBFF]$/, '') + SHORTENED }))
  each(a => a.type === 'thought', () => null)
  each(() => true, () => null)

  for (const [runId, steps] of dropped) {
    steps.sort((a, b) => a.at - b.at)
    const first = steps[0]?.at
    if (first !== undefined) list[first] = earlierSteps(runId, steps.map(s => s.step))
  }
  return list.filter(a => a !== null)
}
