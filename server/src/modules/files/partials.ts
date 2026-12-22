import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Platform } from '../../platform/index.ts'

export const PARTIAL_IDLE_MS = 60 * 60 * 1000
const PARTIAL = /\.partial-\d+-\d+$/

const unlessGone = (error: NodeJS.ErrnoException): null => {
  if (error.code === 'ENOENT') return null
  throw error
}

export async function sweepPartials({ config, clock, log }: Pick<Platform, 'config' | 'clock' | 'log'>): Promise<number> {
  const idle = async (path: string) => {
    const found = await stat(path).catch(unlessGone)
    const idleMs = found ? clock.now().getTime() - found.mtimeMs : 0
    return found && idleMs >= PARTIAL_IDLE_MS ? { path, bytes: found.size, idleMs } : null
  }
  const entries = await readdir(config.filesDir, { recursive: true, withFileTypes: true }).catch(unlessGone)
  const left = []
  for (const entry of entries ?? []) {
    const partial = entry.isFile() && PARTIAL.test(entry.name) ? await idle(join(entry.parentPath, entry.name)) : null
    if (partial) left.push(partial)
  }
  if (!left.length) return 0
  log.info('files.partials_found', { files: left.length, bytes: left.reduce((sum, p) => sum + p.bytes, 0), oldestIdleMs: Math.round(Math.max(...left.map(p => p.idleMs))) })
  let removed = 0
  for (const { path } of left) {
    if (!(await idle(path))) continue
    await rm(path, { force: true })
    removed++
  }
  log.info('files.partials_removed', { files: removed })
  return removed
}
