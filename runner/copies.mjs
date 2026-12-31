import { UNUSED_DAYS } from './grok-home.mjs'

const USED_WITHIN_MS = UNUSED_DAYS * 24 * 60 * 60 * 1000
const nameOf = (agent, id) => `${agent}/${id}`

const TIMED = /^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function madeSince(id, since) {
  const [, first, second] = TIMED.exec(id) ?? []
  return !!first && parseInt(first + second, 16) >= since
}

export function rememberCopies(saved, clock = Date.now) {
  const isRecent = at => clock() - at < USED_WITHIN_MS
  const used = new Map(Object.entries(saved ?? {}).filter(([, at]) => Number.isFinite(at) && isRecent(at)))
  return {
    has: (agent, id) => isRecent(used.get(nameOf(agent, id))),
    use: (agent, id) => void used.set(nameOf(agent, id), clock()),
    saved: () => used.size ? Object.fromEntries(used) : undefined,
  }
}
