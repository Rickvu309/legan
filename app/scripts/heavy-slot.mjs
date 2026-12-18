import { spawn } from 'node:child_process'
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export const REFUSED = 75
const HELD = 'LEGAN_HEAVY_HELD'
const SLOT = /^slot-\d+\.json$/
const POLL_MS = 500
const UNWRITTEN_MS = 10_000

const count = (text, min) => /^\d+$/.test(text ?? '') && Number(text) >= min ? Number(text) : undefined

function settings(env) {
  return {
    dir: env.LEGAN_HEAVY_DIR || join(tmpdir(), 'legan-heavy-slots'),
    capacity: count(env.LEGAN_HEAVY_SLOTS, 1) ?? Math.max(1, Math.floor(availableParallelism() / 12)),
    waitMs: (count(env.LEGAN_HEAVY_WAIT, 0) ?? 120) * 1000,
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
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
  if (Number.isInteger(slot.pid)) return !alive(slot.pid)
  try {
    return Date.now() - statSync(path).mtimeMs > UNWRITTEN_MS
  } catch {
    return false
  }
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

function holders(dir) {
  return readdirSync(dir).filter(name => SLOT.test(name)).sort()
    .map(name => read(join(dir, name)))
    .filter(slot => slot && Number.isInteger(slot.pid) && alive(slot.pid))
}

function heldAbove(env) {
  const path = env[HELD]
  if (!path) return false
  const slot = read(path)
  return Boolean(slot && Number.isInteger(slot.pid) && alive(slot.pid))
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
    `Refused: "${label}" needs a heavy-check slot and all ${capacity} on this machine stayed busy${waitMs > 0 ? ` for ${duration(waitMs)}` : ''}.`,
    'Heavy checks (browser, Storybook, accessibility, parity, full server suite) run on CI, so many agents can share this machine.',
    'Run node ci/run.mjs changed for the fast preflight, commit, then:',
    '  node ci/dev.mjs land --title "type(scope): subject" --body-file <file>   pushes and opens the PR',
    '  node ci/dev.mjs land --status --wait                                    follows CI and prints only the failing lines',
    'Run a heavy check locally only to diagnose a failure CI already showed, one at a time.',
  ].join('\n')
}

function hold(path) {
  process.env[HELD] = path
  const release = () => {
    process.off('exit', release)
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    if (process.env[HELD] === path) delete process.env[HELD]
    if (read(path)?.pid !== process.pid) return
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

export async function heavySlot(label) {
  const env = process.env
  if (env.CI || heldAbove(env)) return () => {}
  const { dir, capacity, waitMs } = settings(env)
  mkdirSync(dir, { recursive: true })
  const cwd = process.cwd()
  const record = JSON.stringify({ pid: process.pid, label, cwd, worktree: worktreeOf(cwd), start: Date.now() })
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
  return hold(path)
}

if (import.meta.main) {
  const [label, separator, ...command] = process.argv.slice(2)
  if (!label || separator !== '--' || !command.length) {
    console.error('Usage: node app/scripts/heavy-slot.mjs <label> -- <command> [args...]\nRuns the command while it holds one of the heavy-check slots this machine shares. One quoted command runs in a shell.')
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
