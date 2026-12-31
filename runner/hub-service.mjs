import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { quiet } from './agents.mjs'
import { leganHere } from './command.mjs'
import { signalTo, startOfLiving } from './family.mjs'
import { alive } from './home.mjs'
import { openEnv } from './reach.mjs'
import { hubLogFiles } from './hub-log.mjs'
import { hubStore } from './hub-store.mjs'
import { removeFiles } from './own-files.mjs'
import { UPDATE_EXIT, installed } from './update.mjs'

const LABEL = 'app.legan.hub'
const UNIT = 'legan-hub.service'
const CLI = fileURLToPath(new URL('./cli.mjs', import.meta.url))
const FOLDERS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']
const STOP_SECONDS = 45
const STOP_MS = 35_000
const KILL_MS = 5000
const AGAIN_MS = 5000
const CLOCK_SLIP = 2
const TICKS = 100
const PS_MS = 2000
const START_TRIES = 5
const START_TRY_MS = 200
const LINKED = join('runner', 'current', 'cli.mjs')

const ps = pid => new Promise(ok => {
  execFile('ps', ['-o', 'lstart=', '-p', String(pid)], { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, timeout: PS_MS }, (error, stdout) => ok(error ? '' : stdout.trim()))
})

function bornOnLinux(pid) {
  try {
    const ticks = readFileSync(`/proc/${pid}/stat`, 'utf8').split(')').at(-1).trim().split(' ')[19]
    const [, booted] = /^btime (\d+)$/m.exec(readFileSync('/proc/stat', 'utf8'))
    return Number(booted) + Number(ticks) / TICKS
  } catch {
    return null
  }
}

export async function bornAt(pid) {
  if (process.platform === 'linux') return bornOnLinux(pid)
  const at = Date.parse(`${await ps(pid)} UTC`)
  return Number.isNaN(at) ? null : at / 1000
}

export async function recordOf(pid) {
  for (let left = START_TRIES; ; await sleep(START_TRY_MS)) {
    const record = { pid, started: await bornAt(pid), start: startOfLiving(pid) }
    if (record.start !== undefined || record.started !== null) return record
    if (--left === 0) throw new Error('This computer doesn’t say when a program on it started.')
  }
}

export function isSame(one, other) {
  if (!one || one.pid !== other?.pid) return false
  if (one.start && other.start) return one.start === other.start
  if (Number.isFinite(one.started) && Number.isFinite(other.started)) return Math.abs(one.started - other.started) <= CLOCK_SLIP
  return true
}

export async function foundAgain({ pid, started, start, ...rest } = {}) {
  if (!Number.isInteger(pid) || pid <= 1 || !alive(pid)) return null
  if (!start && !Number.isFinite(started)) return null
  const now = startOfLiving(pid)
  if (now === null) return null
  if (now === undefined) return { ...rest, pid, started, start, sure: false }
  const born = start ? null : await bornAt(pid)
  if (!start && born === null) return process.platform === 'linux' ? null : { ...rest, pid, started, sure: false }
  const same = start ? start === now : Math.abs(born - started) <= CLOCK_SLIP
  return same ? { ...rest, pid, started, start: now, sure: true } : null
}

export const isStill = async one => !!await foundAgain(one)

async function leftOf(one, signal, ms) {
  let sent = false
  for (const end = performance.now() + ms; ; await sleep(50)) {
    const now = await foundAgain(one)
    if (!now) return null
    one = now
    if (one.sure && !sent) {
      signalTo(one.pid, signal)
      sent = true
    }
    if (performance.now() >= end) return one
  }
}

export async function endLeft(left, waitMs = STOP_MS, killMs = KILL_MS) {
  let stuck = null
  for (const one of left) {
    if (one.pid === process.pid) continue
    const old = await leftOf(one, 'SIGTERM', waitMs)
    const held = old && await leftOf(old, 'SIGKILL', killMs)
    stuck ??= held
  }
  return stuck
}

const xml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const percent = text => text.replaceAll('%', '%%')
const unitText = text => `"${percent(text.replaceAll('\\', '\\\\').replaceAll('"', '\\"'))}"`

const unitWord = text => unitText(text).replaceAll('$', '$$$$')
const plistText = text => `<string>${xml(text)}</string>`

const plist = ({ command, env, home }) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${command.map(part => `    ${plistText(part)}`).join('\n')}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([name, value]) => `    <key>${name}</key><string>${xml(value)}</string>`).join('\n')}
  </dict>
  <key>WorkingDirectory</key><string>${xml(home)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key><false/>
  </dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ExitTimeOut</key><integer>${STOP_SECONDS}</integer>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>${xml(join(home, 'hub', 'errors.log'))}</string>
</dict>
</plist>
`

const unit = ({ command, env, home }) => `[Unit]
Description=Legan hub
StartLimitIntervalSec=0

[Service]
Type=simple
ExecStart=${command.map((part, index) => index ? unitWord(part) : unitText(part)).join(' ')}
WorkingDirectory=${percent(home)}
${Object.entries(env).map(([name, value]) => `Environment=${unitText(`${name}=${value}`)}`).join('\n')}
Restart=on-failure
RestartSec=5
KillMode=mixed
TimeoutStopSec=${STOP_SECONDS}

[Install]
WantedBy=default.target
`

function folderOf(command, env) {
  const runs = path => { try { accessSync(path, constants.X_OK); return true } catch { return false } }
  return (env.PATH ?? '').split(delimiter).filter(isAbsolute).find(folder => runs(join(folder, command)))
}

function serviceEnv(home, env) {
  const own = folderOf('tailscale', env)
  return {
    PATH: [...new Set([...FOLDERS, ...(own ? [own] : [])])].join(delimiter),
    LEGAN_HOME: home.home,
    ...(env.LEGAN_TAILSCALE && { LEGAN_TAILSCALE: env.LEGAN_TAILSCALE }),
  }
}

const detach = (command, { cwd, env }) => spawn(command[0], command.slice(1), { cwd, detached: true, stdio: 'ignore', env }).unref()

function write(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(`${file}.tmp`, text, { mode: 0o600 })
  renameSync(`${file}.tmp`, file)
}

function userName() {
  try {
    return userInfo().username || null
  } catch {
    return null
  }
}

const refused = (reason, message, more) => Object.assign(new Error(message), { reason, ...more })

const linksOf = home => ({ node: join(home.home, 'node', 'bin', 'node'), linked: join(home.home, LINKED) })

export function hubServiceOf(home, store, { env = process.env, platform = process.platform, userHome = homedir(), run = quiet, launch = detach, tryMs = 1000, endMs, killMs, endEarlier = endLeft } = {}) {
  const { node, linked } = linksOf(home)
  const wanted = { command: [node, linked, 'hub', 'service'], env: serviceEnv(home, env), home: home.home }
  const uid = process.getuid?.()
  const target = `gui/${uid}/${LABEL}`
  const ask = (command, args) => run(command, args, undefined, (STOP_SECONDS + 15) * 1000)
  const systemctl = async (...args) => !(await ask('systemctl', ['--user', ...args])).failed
  const launchctl = async (...args) => !(await ask('launchctl', args)).failed

  const launchd = {
    file: join(userHome, 'Library', 'LaunchAgents', `${LABEL}.plist`),
    text: plist(wanted),
    names: plistText(linked),
    loaded: async () => (await ask('launchctl', ['print', target])).stdout,
    runs: () => launchctl('print', target),
    async stop() {
      await launchctl('bootout', target)
      for (const end = performance.now() + (STOP_SECONDS + 5) * 1000; await this.runs() && performance.now() < end;) await sleep(tryMs / 2)
    },
    async forget() { rmSync(this.file, { force: true }) },
    async start() {
      await launchctl('enable', target)
      for (let tries = 0; tries < 10; tries++) {
        if (await launchctl('bootstrap', `gui/${uid}`, this.file)) return
        await sleep(tryMs)
      }
      throw refused('service_refused', 'macOS didn’t accept the background service of the hub. Log out and back in, then turn on the hub again.')
    },
  }
  const systemd = {
    file: join(env.XDG_CONFIG_HOME || join(userHome, '.config'), 'systemd', 'user', UNIT),
    text: unit(wanted),
    names: unitWord(linked),
    loaded: async () => (await ask('systemctl', ['--user', 'show', UNIT, '--property=ExecStart'])).stdout,
    runs: async () => await systemctl('is-active', UNIT) && await systemctl('is-enabled', UNIT),
    stop: () => systemctl('stop', UNIT),
    async forget() {
      await systemctl('disable', UNIT)
      for (const file of [this.file, join(dirname(this.file), 'default.target.wants', UNIT)]) rmSync(file, { force: true })
      await systemctl('daemon-reload')
    },
    async start() {
      if (await systemctl('daemon-reload') && await systemctl('enable', UNIT) && await systemctl('restart', UNIT)) return
      throw refused('service_refused', `systemd didn’t start the background service of the hub. To see why, run: systemctl --user status ${UNIT}`)
    },
  }
  const mac = platform === 'darwin'
  const manager = mac ? launchd : systemd

  async function findKind() {
    if (!installed(home)) return 'detached'
    if (mac) return 'launchd'
    return await systemctl('show-environment') ? 'systemd' : 'background'
  }
  let found = null
  const kind = () => (found ??= findKind())
  const written = () => existsSync(manager.file) ? readFileSync(manager.file, 'utf8') : null

  async function owner() {
    const text = written()
    if (text?.includes(manager.names)) return 'this'
    if (text?.includes(LINKED)) return 'another'
    const loaded = await manager.loaded()
    if ([' ', '\t'].some(gap => loaded.includes(`${gap}${linked}`))) return 'this'
    if (loaded.includes(LINKED)) return 'another'
    return text === null ? null : 'this'
  }

  async function canTurnOff() {
    if (mac || written() === null || await owner() === 'another' || await systemctl('show-environment')) return
    const why = 'The hub runs as a service of systemd, and this terminal can’t reach it'
    const then = `Run this, then try again: export XDG_RUNTIME_DIR=/run/user/${uid}\nIf this computer has no systemd any more, delete ${manager.file} and try again.`
    throw refused('no_systemd', `${why}, so nothing was changed. ${then}`, { kept: `${why}. ${then}` })
  }

  async function canTurnOn() {
    if (await kind() !== 'detached' && await owner() === 'another') throw refused('another_legan', 'Another Legan on this login already has the hub service, so nothing was changed. One login can run one hub.')
    await canTurnOff()
  }

  async function clear({ keep = false } = {}) {
    const ours = await owner() === 'this'
    if (ours) await manager.stop()
    const stuck = await endEarlier([store.loop(), ...store.leftBehind()].filter(Boolean), endMs, killMs)
    if (stuck) {
      const why = `The hub that runs on this computer can’t be ended (process ${stuck.pid}). Restart this computer, then try again.`
      throw refused('stuck', why, { kept: why })
    }
    if (ours && !keep) await manager.forget()
  }

  return {
    canTurnOn,
    canTurnOff,
    async current() {
      found = null
      const name = await kind()
      if (name === 'detached') return true
      if (name === 'background') return isStill(store.loop() ?? undefined)
      return written() === manager.text && manager.runs()
    },
    async start() {
      await canTurnOn()
      const name = await kind()
      const managed = ['launchd', 'systemd'].includes(name)
      await clear({ keep: managed })
      if (managed) {
        write(manager.file, manager.text)
        return manager.start()
      }
      if (name === 'background') launch([node, linked, 'hub', 'background'], { cwd: home.home, env: { ...wanted.env, HOME: userHome } })
      else launch([process.execPath, CLI, 'hub', 'service'], { cwd: home.home, env: { ...openEnv(['NODE_OPTIONS'], env), LEGAN_HOME: home.home, ...(env.LEGAN_TAILSCALE && { LEGAN_TAILSCALE: env.LEGAN_TAILSCALE }) } })
    },
    async remove() {
      await canTurnOff()
      await clear()
    },
    async comesBack() {
      const name = await kind()
      if (name === 'detached') return 'by_hand'
      if (name === 'launchd') return 'at_sign_in'
      if (name === 'background') return written() === null ? 'no_service' : 'unknown'
      if (written() === null ? store.settings().on : !await systemctl('is-enabled', UNIT)) return 'not_enabled'
      const { failed, stdout } = await run('loginctl', ['show-user', String(uid), '--property=Linger'])
      const linger = failed ? null : /^Linger=(yes|no)$/m.exec(stdout)?.[1]
      return { yes: 'yes', no: 'at_sign_in' }[linger] ?? 'unknown'
    },
    async lasts() {
      const comes = await this.comesBack()
      const again = `turn on the hub again with: ${leganHere()} hub on`
      if (comes === 'by_hand') return `This copy of Legan isn’t installed, so the hub doesn’t come back by itself. After a restart of this computer, ${again}`
      if (comes === 'no_service') return `This Linux has no user service manager (systemd --user), so after a restart of this computer, ${again}`
      if (comes === 'not_enabled') return `Its background service is set not to start by itself, so after a restart of this computer, ${again}`
      if (comes === 'at_sign_in' && !mac) return `The hub starts when you log in to this computer and stops when you log out. To keep it on without you, run: sudo loginctl enable-linger ${userName() ?? uid}`
      if (comes === 'yes') return 'It starts by itself after a restart of this computer, and again if it ever stops by accident.'
      return 'It starts by itself when you log in to this computer, and again if it ever stops by accident.'
    },
  }
}

export async function removeHub(home, { signal, ...options } = {}) {
  const store = hubStore(home)
  const had = store.exists()
  await hubServiceOf(home, store, options).remove()
  signal?.throwIfAborted()
  removeFiles(home.home, hubLogFiles)
  removeFiles(home.home, /^hub-use\.json(?:\.\d+\.tmp)?$/)
  store.remove()
  return had
}

export async function hubLoop({ home, store, log, againMs = AGAIN_MS, endMs, killMs, endEarlier = endLeft }) {
  const ending = new AbortController()
  let child = null
  const end = () => {
    ending.abort()
    child?.kill('SIGTERM')
  }
  process.once('SIGTERM', end)
  process.once('SIGINT', end)
  async function one() {
    const [node, cli] = installed(home) ? [linksOf(home).node, linksOf(home).linked] : [process.execPath, CLI]
    try {
      child = spawn(node, [cli, 'hub', 'service'], { stdio: 'ignore', env: process.env })
      const [code, signal] = await once(child, 'exit')
      return code ?? signal
    } catch (error) {
      return error.code ?? error.name
    } finally {
      child = null
    }
  }
  try {
    for (let stuck; !ending.signal.aborted && (stuck = await endEarlier([store.loop()].filter(Boolean), endMs, killMs));) {
      log(`An earlier hub can’t be ended (process ${stuck.pid}). Legan tries again in ${againMs / 1000} seconds.`)
      await sleep(againMs, null, { signal: ending.signal }).catch(() => {})
    }
    if (!ending.signal.aborted) store.setLoop(await recordOf(process.pid))
    while (!ending.signal.aborted) {
      const why = await one()
      if (why === 0 || ending.signal.aborted) break
      if (why === UPDATE_EXIT) continue
      log(`The hub ended (${typeof why === 'number' ? `exit ${why}` : why}). It starts again in ${againMs / 1000} seconds.`)
      await sleep(againMs, null, { signal: ending.signal }).catch(() => {})
    }
  } finally {
    process.off('SIGTERM', end)
    process.off('SIGINT', end)
    store.clearLoop()
  }
  return 0
}
