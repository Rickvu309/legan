import { readdir, stat, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Platform } from '../../platform/index.ts'

export const PARTIAL_IDLE_MS = 60 * 60 * 1000
const MOST_REMOVED = 100
export const PARTIAL = /\.partial-\d+-\d+$/

const unlessGone = (error: NodeJS.ErrnoException): null => {
  if (error.code === 'ENOENT') return null
  throw error
}

export async function sweepPartials({ config, clock, log, files }: Pick<Platform, 'config' | 'clock' | 'log' | 'files'>): Promise<number> {
  const idle = async (path: string) => {
    const found = await stat(path).catch(unlessGone)
    const idleMs = found ? clock.now().getTime() - found.mtimeMs : 0
    return found && idleMs >= PARTIAL_IDLE_MS && !files.writing?.has(path) ? { path, bytes: found.size, idleMs } : null
  }
  const entries = await readdir(resolve(config.filesDir), { recursive: true, withFileTypes: true }).catch(unlessGone)
  const left = []
  for (const entry of entries ?? []) {
    const partial = entry.isFile() && PARTIAL.test(entry.name) ? await idle(join(entry.parentPath, entry.name)) : null
    if (partial) left.push(partial)
  }
  if (!left.length) return 0
  log.info('files.partials_found', { files: left.length, bytes: left.reduce((sum, p) => sum + p.bytes, 0), oldestIdleMs: Math.round(left.reduce((most, p) => Math.max(most, p.idleMs), 0)) })
  let removed = 0
  for (const { path } of left) {
    if (removed === MOST_REMOVED) break
    if ((await idle(path)) && (await unlink(path).then(() => true, unlessGone))) removed++
  }
  log.info('files.partials_removed', { files: removed })
  return removed
}
