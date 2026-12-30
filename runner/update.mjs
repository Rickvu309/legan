import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, toNamespacedPath } from 'node:path'
import { checkServer } from './api.mjs'
import { errorLine } from './redact.mjs'
import { isVersion, newer, restarts } from './restart.mjs'
import { pinned, verifyList } from './trust.mjs'

export { newer }

const FILE = /^[\w-]+\.(mjs|json)$/
const TIMEOUT = 60000
const TRY_MS = 30_000
export const UPDATE_EXIT = 75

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

class DownloadFailed extends Error {}
class SizeMismatch extends Error {}

async function get(url, limit) {
  if (!pinned) return downloadBytes(url)
  try {
    return await downloadBytes(url, limit)
  } catch (error) {
    if (error instanceof SizeMismatch) throw error
    throw new DownloadFailed('The download did not finish.')
  }
}

async function downloadBytes(url, limit) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), redirect: 'error' })
  if (!res.ok) throw new Error(`${url} answered ${res.status}.`)
  if (limit === undefined) return Buffer.from(await res.arrayBuffer())
  const chunks = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.length
    if (size > limit) throw new SizeMismatch('Unexpected download size.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

export async function stageUpdate({ home, origin, version, nodeVersion = process.versions.node }) {
  const latest = JSON.parse(await get(`${origin}/runner/manifest.json`, pinned ? 1024 * 1024 : undefined))
  if (!isVersion(latest?.version) || !newer(latest.version, version)) return { state: 'current' }
  if (!pinned) return stage(home, origin, latest, nodeVersion)
  const next = latest.version
  if (next.length > 50 || !next.split('.').every(n => Number.isSafeInteger(Number(n)))) return { state: 'current' }
  const base = `${origin}/runner/${next}`
  let part
  try {
    const list = verifyList(await get(`${base}/list.json`, 1024 * 1024), await get(`${base}/signature.json`, 16384), next)
    part = join(home.home, 'runner', next + '.part')
    return await stage(home, origin, list, nodeVersion)
  } catch (error) {
    if (part) try { rmSync(part, { recursive: true, force: true }) } catch {}
    if (error instanceof DownloadFailed) throw error
    return { state: 'refused', version: next }
  }
}

function matches(bytes, file) {
  return (!pinned || bytes.length === file.size) && createHash('sha256').update(bytes).digest('hex') === file.sha256
}

function intact({ dir, files }) {
  try {
    return lstatSync(dir).isDirectory() && readdirSync(dir).length === files.length && files.every(file => {
      const path = join(dir, file.path)
      const stat = lstatSync(path)
      return stat.isFile() && stat.size === file.size && matches(readFileSync(path), file)
    })
  } catch {
    return false
  }
}

async function stage(home, origin, manifest, nodeVersion) {
  const needed = manifest.node?.version
  if (needed !== nodeVersion) return { state: isVersion(needed) && newer(needed, nodeVersion) ? 'needs-installer' : 'other-node', version: manifest.version }
  const files = Array.isArray(manifest.files) ? manifest.files : []
  if (!files.length || !files.every(f => FILE.test(f?.path ?? '') && /^[0-9a-f]{64}$/.test(f?.sha256 ?? ''))) throw new Error('The runner manifest lists files Legan does not expect.')
  const root = join(home.home, 'runner')
  const target = join(root, manifest.version)
  const part = `${target}.part`
  rmSync(part, { recursive: true, force: true })
  mkdirSync(part, { recursive: true, mode: 0o700 })
  for (const file of files) {
    const { path } = file
    const bytes = await get(`${origin}/runner/${manifest.version}/${path}`, pinned ? file.size : undefined)
    if (!matches(bytes, file)) {
      rmSync(part, { recursive: true, force: true })
      throw new Error(`The download of ${path} did not match the runner manifest.`)
    }
    writeFileSync(join(part, path), bytes, { mode: 0o600 })
  }
  rmSync(target, { recursive: true, force: true })
  renameSync(part, target)
  return { state: 'staged', version: manifest.version, dir: target, ...(pinned && { files }) }
}

async function tryOut({ dir, version, tryMs = TRY_MS }) {
  const folder = mkdtempSync(join(tmpdir(), 'legan-try-'))
  const env = { LEGAN_HOME: folder, HOME: folder, USERPROFILE: folder, ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }) }
  try {
    return await new Promise(ok => {
      execFile(process.execPath, [join(dir, 'cli.mjs'), 'version'], { cwd: folder, env, timeout: tryMs, killSignal: 'SIGKILL', windowsHide: true }, (error, stdout) => {
        if (error && typeof error.code !== 'number') ok('unsure')
        else ok(!error && stdout.trim() === version ? 'starts' : 'broken')
      })
    })
  } finally {
    try { rmSync(folder, { recursive: true, force: true }) } catch {}
  }
}

function linkedTo(link) {
  try {
    return resolve(link, '..', readlinkSync(link))
  } catch {
    return null
  }
}

function remember(root, target) {
  const version = basename(target)
  const canonical = path => toNamespacedPath(realpathSync.native(path))
  if (!isVersion(version) || !lstatSync(root).isDirectory() || !lstatSync(dirname(target)).isDirectory() ||
      !lstatSync(target).isDirectory() || relative(canonical(root), canonical(target)) !== version) {
    throw new Error("Legan couldn't tell which version is in use.")
  }
  const cli = lstatSync(join(target, 'cli.mjs'), { throwIfNoEntry: false })
  if (cli && !cli.isFile()) {
    throw new Error("Legan couldn't tell which version is in use.")
  }
  const last = join(root, 'last')
  const temp = last + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, version, { flag: 'wx', flush: true })
    renameSync(temp, last)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function switchTo(home, dir) {
  const current = join(home.home, 'runner', 'current')
  const next = `${current}.${process.pid}.tmp`
  const old = process.platform === 'win32' ? linkedTo(current) : null
  if (old) remember(join(home.home, 'runner'), old)
  rmSync(next, { force: true })
  symlinkSync(dir, next, 'junction')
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
    throw new Error(`${error.message}. The link to the version in use could not be put back either: ${again.message}. If Legan does not start again on this computer, run the command from Legan (Router) again.`, { cause: again })
  }
}

export function goBack({ home, version, to, log }) {
  const dir = join(home.home, 'runner', to)
  const records = restarts(home, version)
  if (!existsSync(join(dir, 'cli.mjs'))) {
    records.noWayBack()
    log(`Legan runner ${version} keeps stopping, and ${to} is no longer on this computer, so ${version} stays.`)
    return false
  }
  if (!records.skip()) return false
  try {
    switchTo(home, dir)
  } catch (error) {
    log(`Couldn't go back to Legan runner ${to}: ${errorLine(error, { secrets: home.secrets(), home: home.home })}`)
    return false
  }
  log(`Legan runner ${version} kept stopping before it worked well, so this computer goes back to ${to} until a newer version is out.`)
  return true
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
  home, config, version, log, firstMs = 10_000, everyMs = 6 * 60 * 60 * 1000, idleMs = 2000, gapMs = 3 * 60 * 1000, spreadMs = 2 * 60 * 1000, tryMs,
  clock = Date.now, later = (run, ms) => setTimeout(run, ms).unref(),
}) {
  const records = restarts(home, version)
  const skipped = records.skipped()
  let oldest = skipped && newer(skipped, version) ? skipped : version
  let staged = null
  let checking = null
  let waiting = false
  let switched = false
  let checkedAt = null
  let known = oldest
  let needsCommand = null
  let stop = () => {}

  const check = () => staged ? null : checking ??= download().finally(() => { checking = null })

  function refuse(next) {
    known = next
    staged = null
    log(`This computer couldn’t verify runner ${next}, so it’s still using ${version}. Legan will try again later.`)
  }

  async function download() {
    checkedAt = clock()
    try {
      const result = await stageUpdate({ home, origin: downloadsOf(home, config), version: oldest })
      if (result.state === 'refused') return refuse(result.version)
      needsCommand = result.state === 'needs-installer' ? { version: result.version, why: 'needs_command' } : null
      if (result.state === 'staged') {
        if (pinned && !intact(result)) return refuse(result.version)
        if (!await startsHere(result)) return
        staged = result
        log(`Downloaded Legan runner ${result.version}. It takes over as soon as no work is running.`)
      } else if (result.state === 'needs-installer' && newer(result.version, known)) {
        known = result.version
        log(`Legan runner ${result.version} is out and needs a newer Node.js. To update, run the command on this computer’s page in Legan (Router).`)
      } else if (result.state === 'other-node' && newer(result.version, known)) {
        known = result.version
        log(`Legan runner ${result.version} is out, but Legan can’t tell whether it works with the Node.js on this computer. Version ${version} goes on, and Legan checks again later. There’s nothing you need to do.`)
      }
    } catch (error) {
      if (pinned) return log('This computer couldn’t check for a runner update. Legan will try again later.')
      log(`Couldn't check for a runner update: ${error.message}`)
    }
  }

  async function startsHere({ dir, version: next }) {
    const result = await tryOut({ dir, version: next, tryMs })
    const skip = records.tried(next, result)
    if (result === 'starts') return true
    known = next
    if (skip) oldest = next
    log(`Legan runner ${next} ${result === 'broken' ? 'didn’t start' : 'gave no answer'} when Legan tried it, so version ${version} goes on. ${skip ? 'Legan waits for a newer version.' : 'Legan tries it again at a later check.'}`)
    return false
  }

  function justChecked() {
    const since = clock() - checkedAt
    return checkedAt !== null && since >= 0 && since < gapMs
  }

  function hear(newest) {
    if (!isVersion(newest) || !newer(newest, known)) return
    if (staged || checking || waiting || justChecked()) return
    waiting = true
    later(() => {
      waiting = false
      if (!justChecked()) void check()
    }, Math.random() * spreadMs)
  }

  function takeOver() {
    if (pinned && !intact(staged)) return refuse(staged.version)
    switchTo(home, staged.dir)
    records.switched(staged.version)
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
      if (!switched) return
      stop()
      void runner.close()
    }, idleMs)
    for (const timer of [first, every, idle]) timer.unref()
    stop = () => { for (const timer of [first, every, idle]) clearTimeout(timer) }
  }

  return { hear, watch, stop: () => stop(), takeNow, switched: () => switched, notTaken: () => needsCommand ?? records.notTaken() }
}
