import { WORKSPACE_LIMITS } from '../workspace/index.ts'

const EVENT_BYTES = 256 * 1024
const TYPED = new Set(['seq', 'at', 'costUsd', 'durationMs', 'tokens', 'read', 'result', 'checked', 'evidence', 'compared', 'pullRequest', 'feedback', 'issueRead', 'said'])

export function forReplay<T extends Record<string, unknown>>(event: T): T {
  const text = JSON.stringify(event)
  if (WORKSPACE_LIMITS.storedBytes(text, EVENT_BYTES) <= EVENT_BYTES) return event
  const free = new WeakSet<object>()
  const changes: [Record<string, unknown>, string, number][] = []
  JSON.stringify(event, function (this: Record<string, unknown>, key: string, value: unknown) {
    if (this === event ? !TYPED.has(key) : free.has(this)) {
      if (value !== null && typeof value === 'object') free.add(value)
      if (typeof value === 'number' && Number.isFinite(value) && value !== 0 && (Math.abs(value) < 1e-12 || Math.abs(value) > 1e15)) changes.push([this, key, value])
    }
    return value
  })
  for (const [parent, key, value] of changes) parent[key] = JSON.stringify(value)
  return event
}
