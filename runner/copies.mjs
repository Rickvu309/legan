import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { UNUSED_DAYS } from './grok-home.mjs'

const DAY_MS = 24 * 60 * 60 * 1000
const AFTER_ITS_END_MS = 60 * 1000
const USED_WITHIN_MS = UNUSED_DAYS * DAY_MS
const nameOf = (agent, id) => `${agent}/${id}`
const CODEX = nameOf('codex', '')

const TIMED = /^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function madeSince(id, since) {
  const [, first, second] = TIMED.exec(id) ?? []
  return !!first && parseInt(first + second, 16) >= since
}

export async function codexChanged(id, home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  let last = null
  for (const folder of ['sessions', 'archived_sessions']) {
    const names = await readdir(join(home, folder), { recursive: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error })
    for (const name of names) if (name.includes(id)) last = Math.max(last ?? 0, (await stat(join(home, folder, name))).mtimeMs)
  }
  return last
}

export function dueFor({ at, changed, now }) {
  if (changed === null) return 'keep'
  if (changed > at + AFTER_ITS_END_MS) return 'theirs'
  return now - changed < USED_WITHIN_MS ? 'keep' : 'delete'
}

export function rememberCopies(saved, clock = Date.now) {
  const isRecent = at => clock() - at < USED_WITHIN_MS
  const isKept = (name, at) => isRecent(at) || (name.startsWith(CODEX) && clock() - at < 2 * USED_WITHIN_MS)
  const used = new Map(Object.entries(saved ?? {}).filter(([name, at]) => Number.isFinite(at) && isKept(name, at)))
  return {
    has: (agent, id) => isRecent(used.get(nameOf(agent, id))),
    use: (agent, id) => void used.set(nameOf(agent, id), clock()),
    old: () => [...used].filter(([name, at]) => name.startsWith(CODEX) && !isRecent(at)).map(([name, at]) => ({ id: name.slice(CODEX.length), at })).filter(({ id }) => TIMED.test(id)),
    forget: (agent, id) => void used.delete(nameOf(agent, id)),
    saved: () => used.size ? Object.fromEntries(used) : undefined,
  }
}
