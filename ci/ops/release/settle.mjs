import { answerOf, pageProblem } from './address.mjs'
import { ask, sleep } from './platform.mjs'

export const SETTLE = { answers: 6, gapSeconds: 5, files: 6 }
export const AGREE = { answers: 24, gapSeconds: 5 }
const LONGEST_GAP = 8

const short = sha => (typeof sha === 'string' ? sha.slice(0, 7) : String(sha))
const seconds = ms => `${Math.round(ms / 1000)}s`
const tally = counts => [...counts].sort((a, b) => b[1] - a[1]).map(([key, n]) => `${key} x${n}`).join(', ')
const sum = counts => [...counts.values()].reduce((a, b) => a + b, 0)
const bump = (counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1)

const FRESH = { cache: 'no-store', headers: { connection: 'close' } }

const appFiles = files => Object.fromEntries(Object.entries(files ?? {}).filter(([path]) => path.startsWith('/assets/app/')))

export function newestFiles(files, count) {
  if (!files || typeof files !== 'object' || count <= 0) return []
  const entries = Object.entries(files).filter(([path, since]) => path.startsWith('/') && typeof since === 'string' && Number.isFinite(Date.parse(since)))
  if (!entries.length) return []
  const newest = Math.max(...entries.map(([, since]) => Date.parse(since)))
  const own = entries.filter(([, since]) => Date.parse(since) === newest).map(([path]) => path).sort()
  if (own.length <= count) return own
  return Array.from({ length: count }, (_, i) => own[Math.floor((i * own.length) / count)])
}

export async function settleSite({ io, siteUrl, name = 'the site', app = false, sendsTo = null, until = 'the move', needed = true, sha, waitMs, turn = 0, answers = SETTLE.answers, gapMs = SETTLE.gapSeconds * 1000, files = SETTLE.files, now = Date.now, pause = sleep, timeout }) {
  const look = { timeout, init: FRESH }
  const start = now()
  const old = new Map()
  const missing = new Map()
  const other = new Map()
  const seen = new Map()
  let stamp = null
  let sample = null
  let firstNew = null
  let oldAfterNew = 0
  let streak = 0
  let streakStart = null
  let longest = 0
  let rounds = 0
  let gap = gapMs
  while (true) {
    rounds++
    const at = now()
    let good = true
    const file = sample?.length && streak % 2 ? sample[(turn + (streak >> 1)) % sample.length] : null
    if (file) {
      const res = await ask(siteUrl, file, look)
      if (res.status !== 200 || res.type.includes('text/html')) {
        good = false
        bump(missing, `${file} ${res.status === 200 ? 'answered a page' : res.status || res.failure}`)
      }
    } else {
      stamp = await ask(siteUrl, '/version.json', look)
      const commit = stamp.status === 200 && typeof stamp.json?.commit === 'string' ? stamp.json.commit : null
      if (commit !== sha) {
        good = false
        if (commit) {
          bump(old, short(commit))
          if (firstNew !== null) oldAfterNew++
        } else bump(other, `/version.json ${stamp.status || stamp.failure}`)
      } else {
        if (stamp.json.dirty === true) {
          good = false
          bump(other, `/version.json dirty`)
        }
        sample ??= newestFiles(app ? appFiles(stamp.json.files) : stamp.json.files, files)
        if (firstNew === null) {
          firstNew = at - start
          gap = gapMs
        }
      }
    }
    if (good && streak + 1 >= answers) {
      seen.clear()
      seen.set(`GET ${new URL('/version.json', siteUrl)} `, Promise.resolve(stamp))
      const page = await pageProblem(siteUrl, app, { ...look, once: seen, sendsTo })
      if (page) {
        good = false
        bump(other, `${page.path} ${answerOf(page.res)}`)
      }
    }
    if (good) {
      if (streak === 0) streakStart = at
      streak++
      longest = Math.max(longest, streak)
    } else streak = 0
    const elapsed = now() - start
    if (streak >= answers) {
      const oldCount = sum(old)
      const fileAnswers = sample?.length ? answers >> 1 : 0
      const filesAsked = Math.min(fileAnswers, sample?.length ?? 0)
      const saw = `${oldCount} old answer${oldCount === 1 ? '' : 's'}${old.size ? ` (${tally(old)})` : ''}, ${oldAfterNew} after the first new one, ${sum(missing)} missing file answer${sum(missing) === 1 ? '' : 's'}`
      io.out(`ok      ${name} settled on ${short(sha)} after ${seconds(elapsed)}: ${answers} answers in a row over ${seconds(now() - streakStart)}, ${fileAnswers} of them from ${filesAsked} new hashed file${filesAsked === 1 ? '' : 's'}; first new answer after ${seconds(firstNew)}; saw ${saw}`)
      return { ok: true, seen, elapsedMs: elapsed, firstNewMs: firstNew, old, oldAfterNew, missing, rounds }
    }
    if (elapsed + gap >= waitMs) {
      io.out(`${needed ? 'failed' : 'note  '}  ${name} did not settle on ${short(sha)} within ${seconds(waitMs)}: longest run ${longest} of ${answers} answers`)
      if (old.size) io.out(`  old answers     ${tally(old)}${firstNew === null ? ', never the new commit' : `, ${oldAfterNew} after the first new one at ${seconds(firstNew)}`}`)
      if (missing.size) io.out(`  missing files   ${tally(missing)}`)
      if (other.size) io.out(`  other answers   ${tally(other)}`)
      if (!needed) io.out(`note    ${name} is not needed before ${until}, so the deploy goes on. A new address can take a while to get its certificate, and a computer that asked for it too early can remember "not found" for 30 minutes. Look again with node ci/ops.mjs move`)
      return { ok: false, elapsedMs: elapsed, firstNewMs: firstNew, old, oldAfterNew, missing, rounds }
    }
    await pause(gap)
    gap = Math.min(gap * 2, gapMs * LONGEST_GAP)
  }
}
