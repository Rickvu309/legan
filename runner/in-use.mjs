import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { bootOf, marked, startOf, startOfLiving } from './family.mjs'

const ONE_RUN_AT_A_TIME = false
const DAMAGED_MS = 60_000
const WAIT_MS = [40, 200]
const NOTE = /^[0-9a-f-]{36}$/

const inTheWay = (kind, other) => kind === 'check' || !['ask', 'run'].includes(other) || kind === other && (kind === 'ask' || ONE_RUN_AT_A_TIME)
const gone = error => error.code === 'ENOENT'

function noteOf(path) {
  let text
  let at
  try {
    text = readFileSync(path, 'utf8')
    at = statSync(path).mtimeMs
  } catch (error) {
    return gone(error) ? null : { damaged: true, at: Date.now() }
  }
  try {
    const { kind, pid, started, boot } = JSON.parse(text)
    if (typeof kind === 'string' && Number.isInteger(pid) && (started === null || typeof started === 'string')) return { kind, pid, started, boot }
  } catch {}
  return { damaged: true, at }
}

const known = async (ask, tries = 3) => {
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(WAIT_MS[1])
    const said = ask()
    if (said) return said
  }
  return null
}

async function lives(mark, { pid, started, boot, damaged, at }, knows) {
  if (damaged) return Math.abs(Date.now() - at) < DAMAGED_MS
  const here = knows.boot()
  if (boot && here && boot !== here) return false
  if (!boot || !started) return isThere(pid)
  const now = here ? knows.startNow(pid) : undefined
  return now === started || now === undefined && isThere(pid) || await marked(mark)
}

const isThere = pid => { try { return process.kill(pid, 0) } catch (error) { return error.code !== 'ESRCH' } }

async function others(folder, kind, own, knows) {
  for (const mark of readdirSync(folder)) {
    if (mark === own || !NOTE.test(mark)) continue
    const note = noteOf(join(folder, mark))
    if (!note) continue
    if (!await lives(mark, note, knows)) rmSync(join(folder, mark), { force: true })
    else if (inTheWay(kind, note.kind)) return note.kind ?? 'check'
  }
  return null
}

export const isBusy = why => ['check', 'ask', 'run'].includes(why)

export const dropUse = ({ folder }, mark) => { try { rmSync(join(folder, mark), { force: true }) } catch {} }

export function layIn({ folder, tells = [] }) {
  try { return readdirSync(folder).filter(name => tells.includes(name)) } catch { return [] }
}

export function clearAllBut({ folder, keeps }) {
  try {
    if (!lstatSync(folder).isDirectory()) return
    for (const name of readdirSync(folder)) if (!keeps.includes(name)) remove(join(folder, name))
  } catch {}
}

const remove = path => { try { rmSync(path, { recursive: true, force: true, maxRetries: 3 }) } catch {} }

function write(folder, path, note) {
  for (let tries = 0; ; tries++) try {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    writeFileSync(`${path}.half`, note, { mode: 0o600 })
    return renameSync(`${path}.half`, path)
  } catch (error) {
    if (!gone(error) || tries > 2) throw error
  }
}

export async function takeUse({ folder, kind, waitMs }, mark, over = () => false, { boot = bootOf, start = startOf, startNow = startOfLiving } = {}) {
  const path = join(folder, mark)
  const [started, booted] = [await known(() => start(process.pid)), await known(boot)]
  if (!started || !booted || over()) return 'unknown'
  const note = JSON.stringify({ kind, pid: process.pid, started, boot: booted })
  for (const last = performance.now() + waitMs; ;) {
    write(folder, path, note)
    const busy = await others(folder, kind, mark, { boot, startNow })
    if (!busy) return null
    dropUse({ folder }, mark)
    if (over() || (kind === 'check' && busy === 'run') || performance.now() >= last) return busy
    const [least, most] = WAIT_MS
    await sleep(least + Math.random() * (most - least))
    if (over()) return busy
  }
}
