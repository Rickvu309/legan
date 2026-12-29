import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import pkg from './package.json' with { type: 'json' }
import { programFile } from './reach.mjs'
import { newer } from './update.mjs'

export const PROVEN = ['1.0.121', '1.0.122']
const AGAIN_MS = 6 * 60 * 60 * 1000
export const SHOWN = ', shown'
export const isShown = name => name.endsWith(SHOWN)
const PLAIN = /^\d+\.\d+\.\d+$/

const problem = (error, reason = 'sandbox_unavailable') => Object.assign(new Error(error), { reason })

export function versionProblem(version) {
  if (typeof version !== 'string' || !version) return 'missing'
  if (PROVEN.includes(version)) return null
  return PLAIN.test(version) && newer(PROVEN[0], version) ? 'outdated' : 'unchecked'
}

export function refuseOld(version) {
  if (versionProblem(version) === 'outdated') throw problem(`Grok Build ${version} is too old for Legan to keep it in the folder of its work. Update it on this computer to ${PROVEN[0]} or newer, then start the work again.`, 'agent_outdated')
}

function programOf(command, version) {
  const file = programFile(command)
  if (!file) return null
  const { dev, ino, size, mtimeMs } = statSync(file)
  return JSON.stringify({ version, by: pkg.version, file, dev, ino, size, mtimeMs })
}

const isKept = (record, program) => { try { return JSON.stringify(JSON.parse(readFileSync(record, 'utf8'))) === program } catch { return false } }

function keep(record, program) {
  const temp = `${record}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, program, { mode: 0o600, flag: 'wx' })
    renameSync(temp, record)
  } catch {
    rmSync(temp, { force: true })
  }
}

const proveGrok = async (command, options) => (await import('./grok-proof.mjs')).proveGrok(command, options)
const checks = new Map()
const refused = new Set()
const refusedAt = record => join(dirname(record), 'refused.json')

async function look(check, { program, command, record, prove }) {
  try {
    check.open = await prove(command, { signal: check.over.signal })
    if (check.open.some(isShown)) {
      refused.add(program)
      keep(refusedAt(record), program)
    }
    if (!check.open.length && !refused.has(program)) keep(record, program)
  } finally {
    const forget = () => { if (checks.get(program) === check) checks.delete(program) }
    if (check.open?.length) setTimeout(forget, AGAIN_MS).unref()
    else forget()
  }
}

function checkOnce(given) {
  const known = checks.get(given.program)
  if (known) return known
  const check = { waiting: 0, over: new AbortController(), open: null }
  checks.set(given.program, check)
  check.done = look(check, given)
  check.done.catch(() => {})
  return check
}

async function untilStopped(work, signal) {
  if (!signal) return work
  signal.throwIfAborted()
  const { promise: stopped, reject } = Promise.withResolvers()
  const stop = () => reject(signal.reason)
  signal.addEventListener('abort', stop, { once: true })
  try { return await Promise.race([work, stopped]) } finally { signal.removeEventListener('abort', stop) }
}

export async function allowVersion(version, { command, record, checking = false, prove = proveGrok, signal }) {
  if (!versionProblem(version)) return
  const program = PLAIN.test(version) ? programOf(command, version) : null
  if (!program) throw problem(`Legan hasn’t checked Grok Build ${version} yet, so the work didn’t start. Update Legan on this computer, or choose another agent.`)
  const unconfirmed = () => problem(`Legan couldn’t confirm on this computer that Grok Build ${version} stays in the folder of its work, so the work didn’t start. Choose another agent, or update Legan.`)
  if (checking) return
  if (refused.has(program) || isKept(refusedAt(record), program)) throw unconfirmed()
  if (isKept(record, program)) return
  const check = checkOnce({ program, command, record, prove })
  check.waiting++
  try {
    await untilStopped(check.done, signal)
  } catch {
    if (signal?.aborted) throw signal.reason
    throw problem(`Legan couldn’t finish its check of Grok Build ${version} on this computer, so the work didn’t start. Start it again, or choose another agent.`)
  } finally {
    check.waiting--
    if (!check.waiting && !check.open) {
      check.over.abort(signal?.reason)
      if (checks.get(program) === check) checks.delete(program)
    }
  }
  if (check.open.length || refused.has(program)) throw unconfirmed()
}
