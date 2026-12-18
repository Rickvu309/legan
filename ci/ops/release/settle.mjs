import { sleep } from './platform.mjs'

export const SETTLE = { answers: 24, gapSeconds: 5, files: 6 }

const short = sha => (typeof sha === 'string' ? sha.slice(0, 7) : String(sha))
const seconds = ms => `${Math.round(ms / 1000)}s`
const tally = counts => [...counts].sort((a, b) => b[1] - a[1]).map(([key, n]) => `${key} x${n}`).join(', ')
const sum = counts => [...counts.values()].reduce((a, b) => a + b, 0)
const bump = (counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1)

async function fresh(base, path, timeout) {
  try {
    const res = await fetch(new URL(path, base), { redirect: 'manual', cache: 'no-store', headers: { connection: 'close' }, signal: AbortSignal.timeout(timeout) })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {}
    return { status: res.status, type: res.headers.get('content-type') ?? '', json }
  } catch (error) {
    return { status: 0, type: '', json: null, failure: error.cause?.code ?? error.name }
  }
}

export function newestFiles(files, count) {
  if (!files || typeof files !== 'object' || count <= 0) return []
  const entries = Object.entries(files).filter(([path, since]) => path.startsWith('/') && typeof since === 'string' && Number.isFinite(Date.parse(since)))
  if (!entries.length) return []
  const newest = Math.max(...entries.map(([, since]) => Date.parse(since)))
  const own = entries.filter(([, since]) => Date.parse(since) === newest).map(([path]) => path).sort()
  if (own.length <= count) return own
  return Array.from({ length: count }, (_, i) => own[Math.floor((i * own.length) / count)])
}

export async function settleSite({ io, siteUrl, sha, waitMs, answers = SETTLE.answers, gapMs = SETTLE.gapSeconds * 1000, files = SETTLE.files, now = Date.now, pause = sleep, timeout = 15_000 }) {
  const start = now()
  const old = new Map()
  const missing = new Map()
  const other = new Map()
  let sample = null
  let firstNew = null
  let oldAfterNew = 0
  let streak = 0
  let streakStart = null
  let longest = 0
  let rounds = 0
  while (true) {
    rounds++
    const at = now()
    const [stamp, page] = await Promise.all([fresh(siteUrl, '/version.json', timeout), fresh(siteUrl, '/', timeout)])
    const commit = stamp.status === 200 && typeof stamp.json?.commit === 'string' ? stamp.json.commit : null
    let good = true
    if (commit !== sha) {
      good = false
      if (commit) {
        bump(old, short(commit))
        if (firstNew !== null) oldAfterNew++
      } else bump(other, `/version.json ${stamp.status || stamp.failure}`)
    } else {
      if (firstNew === null) firstNew = at - start
      if (stamp.json.dirty === true) {
        good = false
        bump(other, `/version.json dirty`)
      }
      if (sample === null) sample = newestFiles(stamp.json.files, files)
    }
    if (page.status !== 200 || !page.type.includes('text/html')) {
      good = false
      bump(other, `/ ${page.status || page.failure}`)
    }
    if (commit === sha && sample?.length) {
      const answered = await Promise.all(sample.map(path => fresh(siteUrl, path, timeout)))
      answered.forEach((res, i) => {
        if (res.status === 200) return
        good = false
        bump(missing, `${sample[i]} ${res.status || res.failure}`)
      })
    }
    if (good) {
      if (streak === 0) streakStart = at
      streak++
      longest = Math.max(longest, streak)
    } else streak = 0
    const elapsed = now() - start
    if (streak >= answers) {
      const oldCount = sum(old)
      const seen = `${oldCount} old answer${oldCount === 1 ? '' : 's'}${old.size ? ` (${tally(old)})` : ''}, ${oldAfterNew} after the first new one, ${sum(missing)} missing file answer${sum(missing) === 1 ? '' : 's'}`
      io.out(`ok      the site settled on ${short(sha)} after ${seconds(elapsed)}: ${answers} answers in a row over ${seconds(now() - streakStart)}, ${sample?.length ?? 0} new hashed files answered 200 each time; first new answer after ${seconds(firstNew)}; saw ${seen}`)
      return { ok: true, elapsedMs: elapsed, firstNewMs: firstNew, old, oldAfterNew, missing, rounds }
    }
    if (elapsed + gapMs >= waitMs) {
      io.out(`failed  the site did not settle on ${short(sha)} within ${seconds(waitMs)}: longest run ${longest} of ${answers} answers`)
      if (old.size) io.out(`  old answers     ${tally(old)}${firstNew === null ? ', never the new commit' : `, ${oldAfterNew} after the first new one at ${seconds(firstNew)}`}`)
      if (missing.size) io.out(`  missing files   ${tally(missing)}`)
      if (other.size) io.out(`  other answers   ${tally(other)}`)
      return { ok: false, elapsedMs: elapsed, firstNewMs: firstNew, old, oldAfterNew, missing, rounds }
    }
    await pause(gapMs)
  }
}
