import type { Dirent } from 'node:fs'
import { lstat, opendir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { parseId, type Platform } from '../../platform/index.ts'
import { PARTIAL } from './partials.ts'

const TICKS_A_DAY = 24
const GROUP = 500
const LOOKS_AT_ONCE = 8
const PAUSE_MS = 25
const OLD_SECONDS = 7 * 24 * 60 * 60
const RAW_MAIL = /^channels\/email\/[0-9a-f]{64}\.eml$/

type Counted = Pick<Platform, 'config' | 'clock' | 'db' | 'log' | 'shutdown'>

export async function countUnrecorded({ config, clock, db, log, shutdown }: Counted): Promise<void> {
  const started = performance.now()
  const root = resolve(config.filesDir)
  const young = { files: 0, bytes: 0, oldest: 0 }
  const old = { files: 0, bytes: 0, oldest: 0 }
  const seen = { unfinishedFiles: 0, rawMailFiles: 0, unknownNames: 0, lookedAt: 0, errors: 0 }
  let databaseFailed = false
  let group: { accountId: string; id: string }[] = []
  const over = () => shutdown.aborted || databaseFailed
  const missed = (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') seen.errors++
  }

  const weigh = async ({ accountId, id }: (typeof group)[number]) => {
    const found = await lstat(join(root, accountId, id)).catch(missed)
    if (!found) return
    const age = Math.max(0, Math.floor((clock.now().getTime() - found.mtimeMs) / 1000))
    const part = age < OLD_SECONDS ? young : old
    part.files++
    part.bytes += found.size
    part.oldest = Math.max(part.oldest, age)
  }
  const compare = async () => {
    const asked = group
    group = []
    if (over() || !asked.length) return
    const answer = await db
      .query<{ account_id: string; id: string }>('select f.account_id, f.id from files_files f join unnest($1::text[], $2::text[]) as stored (account_id, id) on f.account_id = stored.account_id and f.id = stored.id', [asked.map(f => f.accountId), asked.map(f => f.id)])
      .catch(() => null)
    if (!answer) {
      databaseFailed = true
      seen.errors++
      return
    }
    const recorded = new Set(answer.rows.map(row => `${row.account_id}/${row.id}`))
    const without = asked.filter(f => !recorded.has(`${f.accountId}/${f.id}`))
    for (let i = 0; i < without.length && !over(); i += LOOKS_AT_ONCE) await Promise.all(without.slice(i, i + LOOKS_AT_ONCE).map(weigh))
  }
  const note = async (entry: Dirent, inside: string[]) => {
    const [accountId = ''] = inside
    if (!entry.isFile()) seen.unknownNames++
    else if (PARTIAL.test(entry.name)) seen.unfinishedFiles++
    else if (RAW_MAIL.test([...inside, entry.name].join('/'))) seen.rawMailFiles++
    else if (inside.length === 1 && parseId('acct', accountId) && parseId('file', entry.name)) group.push({ accountId, id: entry.name })
    else seen.unknownNames++
    if (++seen.lookedAt % GROUP) return
    await compare()
    await pause(PAUSE_MS, undefined, { signal: shutdown }).catch(() => {})
  }
  const walk = async (inside: string[]): Promise<void> => {
    try {
      for await (const entry of await opendir(join(root, ...inside))) {
        if (over()) return
        await (entry.isDirectory() ? walk([...inside, entry.name]) : note(entry, inside))
      }
    } catch (error) {
      missed(error as NodeJS.ErrnoException)
    }
  }

  await walk([])
  await compare()
  if (shutdown.aborted) return
  log.info('files.unrecorded_counted', {
    youngFiles: young.files, youngBytes: young.bytes, youngOldestSeconds: young.oldest,
    oldFiles: old.files, oldBytes: old.bytes, oldOldestSeconds: old.oldest,
    ...seen, complete: seen.errors === 0, tookMs: Math.round(performance.now() - started),
  })
}

export function dailyCount(platform: Counted): () => Promise<void> {
  let ticks = 0
  let counting = false
  return async () => {
    if (ticks++ % TICKS_A_DAY || counting || platform.config.s3) return
    counting = true
    await countUnrecorded(platform).finally(() => (counting = false))
  }
}
