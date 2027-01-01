import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export const REFUSED = 75
export const NEEDS_REASON = 77
export const REASON = 'LEGAN_LOCAL'
export const MIN_REASON = 12
export const IDLE = 'LEGAN_STACK_IDLE_MINUTES'
const HELD = 'LEGAN_HEAVY_HELD'
const ADOPT = 'LEGAN_HEAVY_ADOPT'
const SLOT = /^slot-\d+\.json$/
const STACK = /^stack-\d+\.json$/
const RECORD = /^(slot|stack)-\d+\.json$/
const LOG = 'runs.jsonl'
const POLL_MS = 500
const UNWRITTEN_MS = 10_000
const ORPHAN_MS = 60_000
const IN_USE_MS = 10 * 60_000
const CHROME_PROFILES = ['legan-stories-', 'legan-site-', 'legan-parity-', 'legan-check-ui-', 'verify-legan-chrome-']
const LAUNCHERS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'env', 'timeout', 'nohup', 'setsid', 'bun', 'bunx', 'npm', 'npx', 'node'])

export const CI_ROUTE = [
  'Get this one check from CI now, from your commit and before a PR exists:',
  '  node ci/dev.mjs remote <lane>   such as remote stories --only <story id pattern>, remote server <test file> or remote drive <step>...',
  '  node ci/dev.mjs remote <lane> --repeat <n>   runs an unreliable test n times at once on n machines and prints "k of n passed"',
  '  node ci/dev.mjs remote drive --site https://design.legan.app <step>...   design audit pictures of the public design site or landing page, spread over runners',
  'Or land the branch so CI runs every lane: run node ci/run.mjs quick, commit, then:',
  '  node ci/dev.mjs land --title "type(scope): subject" --body-file <file>   pushes and opens the PR',
  '  node ci/dev.mjs land --status --wait                                    follows CI and prints only the failing lines',
]

const count = (text, min) => /^\d+$/.test(text ?? '') && Number(text) >= min ? Number(text) : undefined

export function settings(env = process.env) {
  return {
    dir: env.LEGAN_HEAVY_DIR || join(tmpdir(), 'legan-heavy-slots'),
    capacity: count(env.LEGAN_HEAVY_SLOTS, 1) ?? Math.max(1, Math.floor(availableParallelism() / 24)),
    waitMs: (count(env.LEGAN_HEAVY_WAIT, 0) ?? 0) * 1000,
  }
}

export function idleLimitMs(env = process.env) {
  const minutes = Number(env[IDLE])
  return (env[IDLE] && minutes > 0 ? minutes : 30) * 60_000
}

export function localReason(env = process.env) {
  const reason = (env[REASON] ?? '').trim()
  return reason.length >= MIN_REASON ? reason : null
}

const REPEATING = /\b(repeat|repeats|repeating|loop|loops|looping)\b|\b\d+ times\b/i

export const repeatsATest = reason => REPEATING.test(reason ?? '')

export function repeatRefusal(label) {
  return [
    `Not started: "${label}" with a reason that repeats a test. Repeat it on CI instead, every copy at once on its own machine:`,
    '  node ci/dev.mjs remote <task> --repeat <n>   such as remote ui --only "<test name>" --repeat 20 or remote stories --only "^<story id>$" --repeat 20',
    'It prints "k of n passed" with the failing lines of each failed copy, and downloads their evidence.',
  ].join('\n')
}

export function reasonRefusal(label) {
  return [
    `Not started: "${label}" is a heavy check, and heavy checks run on CI so many agents can share this machine.`,
    ...CI_ROUTE,
    'Run it here only to iterate on a failure CI already showed, and say why in the same command:',
    `  ${REASON}="<why it must run here, ${MIN_REASON} characters or more>" <the same command>`,
  ].join('\n')
}

export function processAlive(pid, { denied = true } = {}) {
  try {
    process.kill(pid, 0)
  } catch (error) {
    return denied && error.code === 'EPERM'
  }
  if (process.platform !== 'linux') return true
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    const [state] = fields
    const threads = fields[17]
    return state !== 'X' && !(state === 'Z' && threads === '1')
  } catch {
    return true
  }
}

function read(path) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return null
  }
  try {
    return { ...JSON.parse(text), text }
  } catch {
    return { text }
  }
}

function stale(path, slot) {
  if (Number.isInteger(slot.pid)) return !processAlive(slot.pid)
  try {
    return Date.now() - statSync(path).mtimeMs > UNWRITTEN_MS
  } catch {
    return false
  }
}

function logRun(dir, slot, seconds) {
  if (!slot?.label) return
  const line = { at: new Date(slot.start).toISOString(), label: slot.label, worktree: slot.worktree ?? slot.cwd, reason: slot.reason ?? null, seconds }
  try {
    appendFileSync(join(dir, LOG), JSON.stringify(line) + '\n')
  } catch {}
}

function reclaim(path, text) {
  const aside = `${path}.${process.pid}.reclaim`
  try {
    renameSync(path, aside)
  } catch {
    return
  }
  if (readFileSync(aside, 'utf8') !== text) {
    try {
      linkSync(aside, path)
    } catch {}
  } else if (SLOT.test(basename(path))) {
    logRun(dirname(path), read(aside), null)
  }
  unlinkSync(aside)
}

function create(path, record) {
  try {
    writeFileSync(path, record, { flag: 'wx' })
    return true
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
}

function take(dir, capacity, record) {
  for (let i = 0; i < capacity; i++) {
    const path = join(dir, `slot-${i}.json`)
    if (create(path, record)) return path
    const slot = read(path)
    if (!slot || !stale(path, slot)) continue
    reclaim(path, slot.text)
    if (create(path, record)) return path
  }
  return null
}

const records = (dir, pattern) => readdirSync(dir).filter(name => pattern.test(name)).sort().map(name => ({ path: join(dir, name), ...read(join(dir, name)) }))

function holders(dir) {
  return records(dir, SLOT).filter(slot => Number.isInteger(slot.pid) && processAlive(slot.pid))
}

function heldAbove(env) {
  const path = env[HELD]
  if (!path) return false
  const slot = read(path)
  return Boolean(slot && Number.isInteger(slot.pid) && processAlive(slot.pid))
}

function worktreeOf(cwd) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dirname(dir) === dir) return cwd
  }
}

function duration(ms) {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(s / 3600)}h${String(Math.floor(s / 60) % 60).padStart(2, '0')}m`
}

function busyLine(dir, capacity, waitMs) {
  const who = holders(dir).map(slot => `${slot.label} in ${basename(slot.worktree ?? slot.cwd ?? '?')} for ${duration(Date.now() - slot.start)}`)
  const then = waitMs > 0 ? `; waiting up to ${duration(waitMs)} for one` : ''
  return `heavy-check slots: all ${capacity} on this machine are busy (${who.join('; ') || 'holders exiting'})${then}`
}

function refusal(label, capacity, waitMs) {
  return [
    `Refused: "${label}" needs a heavy-check slot and all ${capacity} on this machine ${waitMs > 0 ? `stayed busy for ${duration(waitMs)}` : 'are busy'}.`,
    'Heavy checks (browser, Storybook, accessibility, parity, full server suite, verify stacks) run on CI, so many agents can share this machine.',
    ...CI_ROUTE,
    'Do not retry in a loop. LEGAN_HEAVY_WAIT=<seconds> waits for a slot when CI cannot show what you need.',
  ].join('\n')
}

function elapsedSeconds(text) {
  const day = /^(\d+)-(.+)$/.exec(text)
  const clock = (day ? day[2] : text).split(':')
  if (!clock.length || clock.some(part => !/^\d+$/.test(part))) return null
  const nums = clock.map(Number)
  const seconds = nums.length === 1 ? nums[0]
    : nums.length === 2 ? nums[0] * 60 + nums[1]
    : nums.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2]
    : null
  if (seconds === null) return null
  return seconds + (day ? Number(day[1]) * 86400 : 0)
}

function processTable() {
  try {
    return execFileSync('ps', ['-eo', 'pid=,ppid=,etime=,args='], { encoding: 'utf8', maxBuffer: 2 ** 26, stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n').map(line => {
        const found = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)
        if (!found) return null
        const seconds = elapsedSeconds(found[3])
        if (seconds === null) return null
        return { pid: Number(found[1]), ppid: Number(found[2]), seconds, args: found[4] }
      }).filter(Boolean)
  } catch {
    return []
  }
}

function launcher(args, worktree) {
  const [program, script = ''] = args.split(/\s+/)
  const name = basename(program)
  if (!LAUNCHERS.has(name)) return false
  if (name !== 'node') return true
  return script.startsWith('-') || !script.startsWith('/') || script.startsWith(worktree + '/')
}

export function ownerOf(pid = process.pid, worktree = worktreeOf(process.cwd())) {
  const table = new Map(processTable().map(p => [p.pid, p]))
  for (let at = table.get(pid)?.ppid; at && at > 1; at = table.get(at)?.ppid) {
    const entry = table.get(at)
    if (!entry) return null
    if (!launcher(entry.args, worktree)) return at
  }
  return null
}

function orphanChromes(table, tmp, orphanMs) {
  const byPid = new Map(table.map(p => [p.pid, p]))
  const profiles = CHROME_PROFILES.map(prefix => `--user-data-dir=${join(tmp, prefix)}`)
  return table.filter(p => !p.args.includes('--type=') && profiles.some(profile => p.args.includes(profile)))
    .filter(p => p.seconds * 1000 >= orphanMs)
    .filter(p => p.ppid <= 1 || !/\bnode\b/.test(byPid.get(p.ppid)?.args ?? ''))
}

export function sweep(env = process.env, say = line => console.error(line), { tmp = tmpdir(), orphanMs = ORPHAN_MS, by = 'a clean-up' } = {}) {
  const { dir } = settings(env)
  mkdirSync(dir, { recursive: true })
  const idleMs = idleLimitMs(env)
  const stopped = []
  for (const record of [...records(dir, SLOT), ...records(dir, STACK)]) {
    if (stale(record.path, record)) {
      reclaim(record.path, record.text)
      continue
    }
    if (!record.stack || Date.now() - record.start <= idleMs) continue
    if (Number.isInteger(record.owner) && processAlive(record.owner)) continue
    const unusedMs = record.touched ? Date.now() - lastTouch(record.touched) : null
    if (unusedMs !== null && unusedMs < IN_USE_MS) continue
    const why = `up ${duration(Date.now() - record.start)}${unusedMs === null ? '' : `, unused for ${duration(unusedMs)},`} with its agent gone`
    try {
      const { path, text: _text, ...kept } = record
      writeFileSync(path, JSON.stringify({ ...kept, stopped: `${by} in ${basename(worktreeOf(process.cwd()))} (process ${process.pid}) stopped it: ${why}` }))
      process.kill(record.pid, 'SIGTERM')
      stopped.push(record)
      say(`swept: stopped ${record.label} in ${basename(record.worktree ?? '?')}, ${why}`)
    } catch {}
  }
  const orphans = orphanChromes(processTable(), tmp, orphanMs)
  for (const chrome of orphans) {
    try {
      process.kill(chrome.pid, 'SIGTERM')
    } catch {}
  }
  if (orphans.length) say(`swept: stopped ${orphans.length} Chrome${orphans.length === 1 ? '' : 's'} whose check had exited (${orphans.map(c => c.pid).join(', ')})`)
  return { stacks: stopped.map(r => r.pid), chromes: orphans.map(c => c.pid) }
}

function hold(path, dir) {
  process.env[HELD] = path
  const release = () => {
    process.off('exit', release)
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    if (process.env[HELD] === path) delete process.env[HELD]
    const slot = read(path)
    if (slot?.pid !== process.pid) return
    logRun(dir, slot, Math.round((Date.now() - slot.start) / 1000))
    try {
      unlinkSync(path)
    } catch {}
  }
  const onSignal = signal => {
    release()
    if (!process.listenerCount(signal)) process.kill(process.pid, signal)
  }
  process.on('exit', release)
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  return release
}

let taken = null

export async function heavySlot(label, { stack = false, alongside = false, reason: own = null } = {}) {
  const env = process.env
  if (env.CI || heldAbove(env)) return () => {}
  const reason = localReason(env) ?? own
  if (!reason || repeatsATest(reason)) {
    console.error(reason ? repeatRefusal(label) : reasonRefusal(label))
    process.exit(NEEDS_REASON)
  }
  const { dir, capacity, waitMs } = settings(env)
  sweep(env, undefined, { by: label })
  const cwd = process.cwd()
  const worktree = worktreeOf(cwd)
  if (alongside && holders(dir).some(slot => slot.stack && slot.worktree === worktree)) return () => {}
  const record = JSON.stringify({ pid: process.pid, label, cwd, worktree, reason, start: Date.now(), ...(stack ? { stack: true, owner: ownerOf(process.pid, worktree) } : {}) })
  const deadline = Date.now() + waitMs
  let path = take(dir, capacity, record)
  if (!path) console.error(busyLine(dir, capacity, waitMs))
  while (!path && Date.now() < deadline) {
    await sleep(POLL_MS)
    path = take(dir, capacity, record)
  }
  if (!path) {
    console.error(refusal(label, capacity, waitMs))
    process.exit(REFUSED)
  }
  taken = path
  return hold(path, dir)
}

export const slotHandOff = () => (taken && read(taken)?.pid === process.pid ? { [ADOPT]: taken } : {})

export function adoptSlot(env = process.env) {
  const path = env[ADOPT]
  if (!path) return false
  const slot = read(path)
  if (!slot?.label) return false
  writeFileSync(path, JSON.stringify({ ...JSON.parse(slot.text), pid: process.pid }))
  delete env[ADOPT]
  hold(path, dirname(path))
  return true
}

export function registerStack(label, { owner = null, env = process.env } = {}) {
  if (env.CI) return () => {}
  const { dir } = settings(env)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `stack-${process.pid}.json`)
  writeFileSync(path, JSON.stringify({ pid: process.pid, label, worktree: worktreeOf(process.cwd()), start: Date.now(), stack: true, owner }))
  const remove = () => {
    try {
      unlinkSync(path)
    } catch {}
  }
  process.on('exit', remove)
  return remove
}

const ownStack = env => {
  const { dir } = settings(env)
  return existsSync(dir) ? records(dir, RECORD).find(record => record.stack && record.pid === process.pid) : undefined
}

export const stoppedBy = (env = process.env) => ownStack(env)?.stopped ?? null

function lastTouch(touched) {
  try {
    return statSync(touched).mtimeMs
  } catch {
    return 0
  }
}

export function stopWhenIdle(touched, onIdle, env = process.env) {
  if (env.CI) return null
  const limit = idleLimitMs(env)
  const own = ownStack(env)
  if (own) {
    const { path, text: _text, ...kept } = own
    writeFileSync(path, JSON.stringify({ ...kept, touched }))
  }
  const timer = setInterval(() => {
    if (Date.now() - lastTouch(touched) > limit) {
      clearInterval(timer)
      onIdle(duration(limit))
    }
  }, Math.min(60_000, Math.max(1000, limit / 4)))
  timer.unref()
  return timer
}

export function logSummary(env = process.env) {
  const { dir } = settings(env)
  const path = join(dir, LOG)
  const runs = existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).flatMap(line => {
    try {
      return [JSON.parse(line)]
    } catch {
      return []
    }
  }) : []
  if (!runs.length) return `No local heavy runs logged in ${path}.`
  const total = runs.reduce((sum, run) => sum + (run.seconds ?? 0), 0)
  const group = key => Object.entries(runs.reduce((acc, run) => {
    const name = key(run)
    acc[name] = acc[name] ?? { runs: 0, seconds: 0 }
    acc[name].runs++
    acc[name].seconds += run.seconds ?? 0
    return acc
  }, {})).sort((a, b) => b[1].seconds - a[1].seconds).map(([name, t]) => `  ${String(t.runs).padStart(4)}  ${duration(t.seconds * 1000).padStart(7)}  ${name}`)
  return [
    `${runs.length} local heavy run${runs.length === 1 ? '' : 's'} since ${runs[0].at}, ${duration(total * 1000)} in all (${path})`,
    'By check:', ...group(run => run.label),
    'By worktree:', ...group(run => basename(run.worktree ?? '?')),
    'Latest:', ...runs.slice(-10).reverse().map(run => `  ${run.at.slice(0, 16)}  ${(run.seconds === null ? 'gone' : duration(run.seconds * 1000)).padStart(7)}  ${run.label}  ${basename(run.worktree ?? '?')}  ${run.reason ?? 'no reason'}`),
  ].join('\n')
}

if (import.meta.main) {
  const [label, separator, ...command] = process.argv.slice(2)
  if (label === '--log') {
    console.log(logSummary())
    process.exit(0)
  }
  if (!label || separator !== '--' || !command.length) {
    console.error(`Usage: node app/scripts/heavy-slot.mjs <label> -- <command> [args...]\n       node app/scripts/heavy-slot.mjs --log\nRuns the command while it holds one of the heavy-check slots this machine shares. One quoted command runs in a shell.\nOutside CI it needs ${REASON}="<why it must run here>". --log sums up the local runs granted so far.`)
    process.exit(2)
  }
  await heavySlot(label)
  const child = spawn(command[0], command.slice(1), { stdio: 'inherit', shell: command.length === 1 })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
  child.on('error', error => {
    console.error(error.message)
    process.exit(1)
  })
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
}
