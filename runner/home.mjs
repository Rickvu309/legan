import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync, chmodSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { ownKeys, sharedKeys } from './account-keys.mjs'
import { checkName } from './command.mjs'
import { startOf } from './family.mjs'
import { useSecrets } from './hub-join.mjs'
import { hubSecrets } from './hub-store.mjs'
import { landing } from './reach.mjs'
import { hiding } from './redact.mjs'
import { secretsOf, signInValues } from './source.mjs'

const WINDOWS = process.platform === 'win32'
const UNSENT_KEPT = 50
const OWN_ANSWER = /^(?:run_[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{32})\.txt(?:\.\d+\.tmp)?$/
const UNSENT_KEPT_MS = 30 * 24 * 60 * 60 * 1000
export const MAX_REPO_NAME = 100
const system32 = (...names) => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...names)

export function legan(home = process.env.LEGAN_HOME || join(homedir(), '.legan')) {
  const path = name => join(home, name)
  const ensure = () => mkdirSync(home, { recursive: true, mode: 0o700 })
  const journals = runJournals(path('runner-runs'))
  const readConfig = () => readJson(path('runner.json'), 'Move it away and pair again. This computer then starts empty: pairing deletes its hub with every key in it, the key it uses another hub with, its AI addresses and its list of repositories, and turns off the sharing of its AI accounts.')
  const readSources = () => readJson(path('sources/list.json'), 'Move it away and add your AI addresses again.') ?? {}
  const seen = new Set()
  const secrets = () => {
    for (const read of [() => [readConfig()?.token].filter(Boolean), () => Object.values(readSources()).flatMap(secretsOf), () => hubSecrets({ home }), () => useSecrets({ home }), () => ownKeys(home), () => sharedKeys(home), signInValues]) try { for (const secret of read()) seen.add(secret) } catch {}
    return [...seen]
  }

  return {
    home,
    tasks: path('tasks'),
    grok: path('grok'),
    work: landing(path('work'), 0),
    ends: path('ends'),
    log: path('runner.log'),
    disconnected: path('disconnected'),
    background: path('background.pid'),
    ensure,
    readConfig,
    secrets,
    writeConfig(config) {
      ensure()
      writePrivate(path('runner.json'), config)
      if (WINDOWS) onlyMe(path('runner.json'))
    },
    readState() {
      const state = readJson(path('runner-state.json'), 'Move it away and start Legan again.') ?? { folders: {} }
      return { ...state, runs: { ...state.runs, ...journals.read() } }
    },
    journals,
    unsent: unsentAnswers(home),
    writeState(state) {
      ensure()
      writePrivate(path('runner-state.json'), state)
    },
    repos: path('repos.json'),
    readRepos() {
      const saved = readJson(path('repos.json'), 'Fix it, or move it away and add your repositories again.')
      const known = secrets()
      const whole = check => String(check?.name).endsWith('…') ? { ...check, name: checkName(check.command, known) } : check
      const cutName = ({ name, key }) => {
        const [, start, sign] = /^(.*?)(…?)$/su.exec(name)
        const shown = hiding({}, known).push(start).trim()
        return shown ? shown + sign : key
      }
      const wasCut = name => typeof name === 'string' && (name.endsWith('…') || name.length >= MAX_REPO_NAME)
      const named = repo => repo && ({
        ...repo, ...(wasCut(repo.name) && { name: cutName(repo) }), ...(Array.isArray(repo?.checks) && { checks: repo.checks.map(whole) }),
      })
      return Array.isArray(saved?.repositories) ? saved.repositories.map(named) : []
    },
    writeRepos(repositories) {
      ensure()
      writePrivate(path('repos.json'), { repositories })
    },
    sources: path('sources'),
    sourceList: path('sources/list.json'),
    sessions: path('hub-sessions'),
    readSources,
    writeSources(sources) {
      mkdirSync(path('sources'), { recursive: true, mode: 0o700 })
      writePrivate(path('sources/list.json'), sources)
    },
    lock() {
      return this.takeLock()?.pid ?? null
    },
    takeLock() {
      ensure()
      const file = path('runner.lock')
      const started = path('runner.lock.started')
      const pid = Number(existsSync(file) && readFileSync(file, 'utf8'))
      const another = pid && pid !== process.pid && alive(pid) ? tookNumber(pid, started) : true
      if (!another) return { pid, unknown: another === null }
      const start = WINDOWS ? String(Math.floor(performance.timeOrigin)) : startOf(process.pid)
      if (start) writeFileSync(started, `${process.pid} ${start}`, { mode: 0o600 })
      writeFileSync(file, String(process.pid), { mode: 0o600 })
      return null
    },
    unlock() {
      const file = path('runner.lock')
      if (existsSync(file) && Number(readFileSync(file, 'utf8')) === process.pid) {
        rmSync(file)
        rmSync(path('runner.lock.started'), { force: true })
      }
    },
  }
}

export function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

export const startMark = (pid, start = startOf(pid)) => `${pid}-${createHash('sha256').update(String(start)).digest('hex').slice(0, 16)}`

export function sameStart(mark) {
  const pid = Number.parseInt(mark, 10)
  if (!(pid > 1) || !alive(pid)) return false
  const start = startOf(pid)
  return !start || mark === startMark(pid, start)
}

function createdAt(pid) {
  const query = `([DateTimeOffset](Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CreationDate).ToUnixTimeMilliseconds()`
  const { status, stdout } = spawnSync(system32('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, encoding: 'utf8', timeout: 10000 })
  return status === 0 && /^\d+$/.test(stdout.trim()) ? Number(stdout) : null
}

function tookNumber(pid, file) {
  const saved = existsSync(file) ? readFileSync(file, 'utf8') : ''
  if (!saved.startsWith(`${pid} `)) return false
  if (WINDOWS) {
    const start = saved.slice(`${pid} `.length)
    const created = /^\d+$/.test(start) ? createdAt(pid) : 0
    return created === null ? null : created > Number(start)
  }
  const start = startOf(pid)
  return !!start && saved !== `${pid} ${start}`
}

export function onlyMe(file) {
  const whoami = spawnSync(system32('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { windowsHide: true, encoding: 'utf8' })
  const sid = /"(S-1-[\d-]+)"/.exec(whoami.stdout ?? '')?.[1]
  const user = sid ? `*${sid}` : process.env.USERNAME
  const icacls = args => spawnSync(system32('icacls.exe'), [file, ...args], { windowsHide: true, encoding: 'utf8' })
  const reset = icacls(['/reset'])
  const result = reset.status === 0 ? icacls(['/inheritance:r', '/grant:r', `${user}:F`]) : reset
  if (result.status !== 0) throw new Error(`Couldn't make ${file} readable only by you: ${(result.stdout || result.stderr || '').trim()}`)
}

function readJson(file, fix) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw new Error(`${file} is not readable JSON. ${fix}`, { cause: error })
  }
}

export function fromHome(path) {
  const inside = relative(homedir(), path).split(sep)
  return inside[0] === '..' || relative(homedir(), path) === path ? null : ['~', ...inside].join('/')
}

function unsentAnswers(home) {
  const dir = join(home, 'unsent')
  const nameOf = id => `${/^[\w-]{1,100}$/.test(id) ? id : createHash('sha256').update(String(id)).digest('hex').slice(0, 32)}.txt`
  return {
    place: id => fromHome(join(dir, nameOf(id))) ?? `the folder “unsent” of its Legan folder, as ${nameOf(id)}`,
    write(id, text) {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      chmodSync(dir, 0o700)
      const file = join(dir, nameOf(id))
      writeText(file, text, { toDisk: true, before: WINDOWS ? onlyMe : undefined })
      for (const name of readdirSync(dir)) if (name.endsWith('.tmp') && OWN_ANSWER.test(name)) rmSync(join(dir, name), { force: true })
      const kept = readdirSync(dir).filter(name => name.endsWith('.txt') && OWN_ANSWER.test(name) && name !== nameOf(id)).map(name => ({ name, at: statSync(join(dir, name)).mtimeMs })).sort((a, b) => b.at - a.at)
      for (const { name, at } of kept.slice(UNSENT_KEPT - 1)) if (Date.now() - at > UNSENT_KEPT_MS) rmSync(join(dir, name), { force: true })
    },
  }
}

function runJournals(dir) {
  const open = new Map()
  const torn = new Set()
  const file = id => join(dir, `${createHash('sha256').update(String(id)).digest('hex').slice(0, 32)}.jsonl`)
  const files = () => { try { return readdirSync(dir) } catch { return [] } }
  const names = () => files().filter(name => name.endsWith('.jsonl'))
  function close(id) {
    const entry = open.get(id)
    if (!entry) return
    open.delete(id)
    closeSync(entry.fd)
  }
  return {
    append(id, text, { toDisk = false } = {}) {
      let entry = open.get(id)
      if (!entry) {
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        entry = { fd: openSync(file(id), 'a', 0o600), bytes: 0 }
        open.set(id, entry)
      }
      const whole = torn.has(id) ? `\n${text}` : text
      torn.add(id)
      entry.bytes += writeAll(entry.fd, whole)
      torn.delete(id)
      if (toDisk) fsyncSync(entry.fd)
      return entry.bytes
    },
    replace(id, text) {
      close(id)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeText(file(id), text)
      torn.delete(id)
      return Buffer.byteLength(text)
    },
    remove(id) {
      close(id)
      torn.delete(id)
      rmSync(file(id), { force: true })
    },
    keep(ids) {
      const wanted = new Set([...ids].map(id => file(id)))
      for (const name of files()) {
        if (/^[0-9a-f]{32}\.jsonl(\.\d+\.tmp)?$/.test(name) && !wanted.has(join(dir, name))) rmSync(join(dir, name), { force: true })
      }
    },
    closeAll() {
      for (const id of [...open.keys()]) close(id)
    },
    read() {
      const runs = {}
      for (const name of names()) {
        const run = replay(readFileSync(join(dir, name), 'utf8'))
        if (run && file(run.id) === join(dir, name)) runs[run.id] = run
      }
      return runs
    },
  }
}

function replay(text) {
  let meta = null
  let built = null
  let seq = 0
  let acked = 0
  const events = new Map()
  for (const line of text.split('\n')) {
    let record
    try { record = JSON.parse(line) } catch { continue }
    if (record?.run && typeof record.run.id === 'string') {
      meta = record.run
      seq = Math.max(seq, Number(meta.seq) || 0)
    } else if (record?.built) {
      built = record.built
    } else if (Number.isInteger(record?.event?.seq)) {
      events.set(record.event.seq, record.event)
      seq = Math.max(seq, record.event.seq)
    } else if (Number.isInteger(record?.acked)) acked = Math.max(acked, record.acked)
  }
  if (!meta) return null
  const pending = [...events.values()].filter(e => e.seq > acked).sort((a, b) => a.seq - b.seq)
  return { ...meta, seq, pending, ...(built && { built }) }
}

export function writePrivate(file, value) {
  writeText(file, JSON.stringify(value, null, 2) + '\n')
}

function writeAll(fd, text) {
  const bytes = Buffer.from(text)
  for (let at = 0; at < bytes.length;) {
    const wrote = writeSync(fd, bytes, at)
    if (!wrote) throw new Error('The disk took none of the bytes to save.')
    at += wrote
  }
  return bytes.length
}

function writeText(file, text, { toDisk = false, before } = {}) {
  const temp = `${file}.${process.pid}.tmp`
  const fd = openSync(temp, 'w', 0o600)
  try {
    before?.(temp)
    writeAll(fd, text)
    if (toDisk) fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  chmodSync(temp, 0o600)
  renameSync(temp, file)
}
