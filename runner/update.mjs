import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkServer } from './api.mjs'
import { errorLine } from './redact.mjs'

const VERSION = /^\d+\.\d+\.\d+$/
const FILE = /^[\w-]+\.(mjs|json)$/
const TIMEOUT = 60000
export const UPDATE_EXIT = 75

export function newer(a, b) {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

export function installed(home) {
  const current = join(home.home, 'runner', 'current')
  try {
    return lstatSync(current).isSymbolicLink()
  } catch {
    return false
  }
}

export function downloadsOf(home, config) {
  const file = join(home.home, 'downloads')
  const saved = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  return checkServer(saved || config.server)
}

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), redirect: 'error' })
  if (!res.ok) throw new Error(`${url} answered ${res.status}.`)
  return Buffer.from(await res.arrayBuffer())
}

export async function stageUpdate({ home, origin, version, nodeVersion = process.versions.node }) {
  const manifest = JSON.parse((await get(`${origin}/runner/manifest.json`)).toString('utf8'))
  if (!VERSION.test(manifest?.version ?? '') || !newer(manifest.version, version)) return { state: 'current' }
  if (manifest.node?.version !== nodeVersion) return { state: 'needs-installer', version: manifest.version }
  const files = Array.isArray(manifest.files) ? manifest.files : []
  if (!files.length || !files.every(f => FILE.test(f?.path ?? '') && /^[0-9a-f]{64}$/.test(f?.sha256 ?? ''))) throw new Error('The runner manifest lists files Legan does not expect.')
  const root = join(home.home, 'runner')
  const target = join(root, manifest.version)
  const part = `${target}.part`
  rmSync(part, { recursive: true, force: true })
  mkdirSync(part, { recursive: true, mode: 0o700 })
  for (const { path, sha256 } of files) {
    const bytes = await get(`${origin}/runner/${manifest.version}/${path}`)
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
      rmSync(part, { recursive: true, force: true })
      throw new Error(`The download of ${path} did not match the runner manifest.`)
    }
    writeFileSync(join(part, path), bytes, { mode: 0o600 })
  }
  rmSync(target, { recursive: true, force: true })
  renameSync(part, target)
  return { state: 'staged', version: manifest.version, dir: target }
}

function linkedTo(link) {
  try {
    return resolve(link, '..', readlinkSync(link))
  } catch {
    return null
  }
}

export function switchTo(home, dir) {
  const current = join(home.home, 'runner', 'current')
  const next = `${current}.${process.pid}.tmp`
  rmSync(next, { force: true })
  symlinkSync(dir, next, 'junction')
  const old = process.platform === 'win32' ? linkedTo(current) : null
  if (old) rmdirSync(current)
  try {
    renameSync(next, current)
  } catch (error) {
    if (old) putBack(old, current, error)
    throw error
  }
}

function putBack(old, current, error) {
  try {
    symlinkSync(old, current, 'junction')
  } catch (again) {
    if (linkedTo(current) === old) return
    throw new Error(`${error.message}. The link to the version in use could not be put back either: ${again.message}. If Legan does not start again on this computer, run the command from Legan (Router) again.`, { cause: error })
  }
}

export function linkKeeper(home, log) {
  const current = join(home.home, 'runner', 'current')
  let last = null
  return () => {
    const now = linkedTo(current)
    if (now) last = now
    if (now || !last || !existsSync(join(last, 'cli.mjs'))) return
    try {
      symlinkSync(last, current, 'junction')
      log('The link to the version in use was missing, so Legan put it back.')
    } catch (error) {
      log(`Couldn't put back the link to the version in use: ${errorLine(error, { secrets: home.secrets(), home: home.home })}`)
    }
  }
}

export function createUpdater({
  home, config, version, log, firstMs = 10_000, everyMs = 6 * 60 * 60 * 1000, idleMs = 2000, gapMs = 3 * 60 * 1000, spreadMs = 2 * 60 * 1000,
  clock = Date.now, later = (run, ms) => setTimeout(run, ms).unref(),
}) {
  let staged = null
  let checking = null
  let waiting = false
  let switched = false
  let checkedAt = null
  let known = version

  const check = () => staged ? null : checking ??= download().finally(() => { checking = null })

  async function download() {
    checkedAt = clock()
    try {
      const result = await stageUpdate({ home, origin: downloadsOf(home, config), version })
      if (result.state === 'staged') {
        staged = result
        log(`Downloaded Legan runner ${result.version}. It takes over as soon as no work is running.`)
      } else if (result.state === 'needs-installer' && newer(result.version, known)) {
        known = result.version
        log(`Legan runner ${result.version} is out and needs a newer runtime. To update, run the command from Legan (Router) again.`)
      }
    } catch (error) {
      log(`Couldn't check for a runner update: ${error.message}`)
    }
  }

  function justChecked() {
    const since = clock() - checkedAt
    return checkedAt !== null && since >= 0 && since < gapMs
  }

  function hear(newest) {
    if (typeof newest !== 'string' || !VERSION.test(newest) || !newer(newest, known)) return
    if (staged || checking || waiting || justChecked()) return
    waiting = true
    later(() => {
      waiting = false
      if (!justChecked()) void check()
    }, Math.random() * spreadMs)
  }

  function takeOver() {
    switchTo(home, staged.dir)
    log(`Switching to Legan runner ${staged.version}.`)
    switched = true
  }

  async function takeNow() {
    await check()
    if (staged && !switched) takeOver()
    return switched
  }

  function watch(runner) {
    const first = setTimeout(check, firstMs)
    const every = setInterval(check, everyMs)
    let waitingFor = ''
    const idle = setInterval(() => {
      if (!staged || switched) return
      const working = runner.busy().join(', ')
      if (working) {
        if (working !== waitingFor) log(`The update waits for ${working}.`)
        waitingFor = working
        return
      }
      try {
        takeOver()
      } catch (error) {
        log(`Couldn't switch to Legan runner ${staged.version}. This version goes on working and tries again at its next check: ${errorLine(error, { secrets: home.secrets(), home: home.home })}`)
        known = staged.version
        staged = null
        return
      }
      for (const timer of [every, idle]) clearInterval(timer)
      clearTimeout(first)
      void runner.close()
    }, idleMs)
    for (const timer of [first, every, idle]) timer.unref()
  }

  return { hear, watch, takeNow, switched: () => switched }
}
