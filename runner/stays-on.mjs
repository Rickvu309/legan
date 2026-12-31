import { readFile, readdir, realpath } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { quiet } from './agents.mjs'
import { foundAgain, hubServiceOf } from './hub-service.mjs'
import { hubStore } from './hub-store.mjs'
import { isKeptAwake } from './keep-awake.mjs'

const EVERY_MS = 10 * 60_000
const AGAIN_MS = 60_000
const KEPT_MS = 15 * 60_000
const MOUNTS = '/proc/self/mountinfo'
const SYS = '/sys'
const SUPPLIES = '/sys/class/power_supply'
const KERNEL = '/proc/sys/kernel/osrelease'
const SLEEPS = ['sleep.target', 'suspend.target', 'hibernate.target', 'hybrid-sleep.target']
const AWAKE_WHEN_IDLE = new Set(['ignore', 'lock'])
const GRAPHICAL = new Set(['x11', 'wayland', 'mir'])
const DESKTOP_SIGNS = ['XDG_CURRENT_DESKTOP', 'DISPLAY', 'WAYLAND_DISPLAY']
const GNOME = 'org.gnome.settings-daemon.plugins.power'
const GNOME_AWAKE = new Set(['nothing', 'blank'])

const yes = { state: 'yes', why: null, fix: null }
const no = (why, fix = null) => ({ state: 'no', why, fix })
const unknown = (why, fix = null) => ({ state: 'unknown', why, fix })

const isYes = line => line?.state === 'yes'

const CHANGES = {
  keep_awake: { line: 'sleep', command: () => ['gsettings', ['set', GNOME, 'sleep-inactive-ac-type', 'nothing']], refused: 'not_changed' },
  start_after_restart: { line: 'restart', command: uid => ['loginctl', ['--no-ask-password', 'enable-linger', String(uid)]], refused: 'needs_password', isDone: line => isYes(line) || line?.why === 'encrypted' },
}

const valueOf = (name, text) => new RegExp(`^${name}=(.*)$`, 'm').exec(text)?.[1].trim() ?? null

function macPower({ failed, stdout }) {
  const from = failed ? null : /^Now drawing from '([^']+)'/m.exec(stdout)?.[1]
  if (!from) return { power: unknown('unreadable'), battery: null }
  return { power: from === 'AC Power' ? yes : no('on_battery'), battery: /^\s*-InternalBattery/m.test(stdout) }
}

async function macSleep({ failed, stdout }, power, { run, hub }) {
  if (failed) return unknown('unreadable')
  if (/^\s*SleepDisabled\s+1\s*$/m.test(stdout)) return yes
  const minutes = /^\s*sleep\s+(\d+)\b/m.exec(stdout)?.[1]
  if (minutes === undefined) return unknown('unreadable')
  if (Number(minutes) === 0) return yes
  if (power.state === 'no') return no('on_battery')
  const live = await hub()
  if (!live) return no('without_hub')
  if (!await isKeptAwake(live.pid, run)) return no('idle', 'mac_never_sleeps')
  return power.state === 'yes' ? { state: 'yes', why: 'kept_by_hub', fix: null } : unknown('unreadable')
}

async function macRestart({ run, user }) {
  const { failed, stdout } = await run('fdesetup', ['status'])
  if (!failed && /^FileVault is On\b/m.test(stdout)) return no('filevault')
  const entered = await run('defaults', ['read', '/Library/Preferences/com.apple.loginwindow', 'autoLoginUser'])
  return !entered.failed && user && entered.stdout.trim() === user ? unknown('automatic_login') : no('at_sign_in')
}

async function linuxPower(folder) {
  let names
  try {
    names = await readdir(folder)
  } catch {
    return { power: unknown('unreadable'), battery: null }
  }
  const supplies = await Promise.all(names.map(async name => {
    const [type, scope, present, online, status] = await Promise.all(['type', 'scope', 'present', 'online', 'status'].map(file => readFile(join(folder, name, file), 'utf8').then(text => text.trim(), () => null)))
    return { type, scope, present, online, status }
  }))
  if (supplies.some(({ type }) => !type)) return { power: unknown('unreadable'), battery: null }
  const batteries = supplies.filter(({ type, scope, present }) => type === 'Battery' && scope !== 'Device' && present !== '0')
  if (!batteries.length) return { power: yes, battery: false }
  const plugs = supplies.filter(({ type, scope, online }) => (type === 'Mains' || type === 'USB') && scope !== 'Device' && online !== null)
  if (plugs.some(({ online }) => online !== '0')) return { power: yes, battery: true }
  if (plugs.length || batteries.some(({ status }) => status === 'Discharging')) return { power: no('on_battery'), battery: true }
  return { power: batteries.some(({ status }) => status === 'Charging') ? yes : unknown('unreadable'), battery: true }
}

async function gnomeSetting(run, from) {
  const [type, after] = await Promise.all(['type', 'timeout'].map(name => run('gsettings', ['get', GNOME, `sleep-inactive-${from}-${name}`])))
  const does = type.failed ? null : /^'([\w-]+)'$/.exec(type.stdout.trim())?.[1]
  const seconds = after.failed ? null : /^(?:\w+ )?(-?\d+)$/.exec(after.stdout.trim())?.[1]
  if (!does || seconds == null) return null
  return GNOME_AWAKE.has(does) || Number(seconds) <= 0 ? 'awake' : 'sleeps'
}

async function gnomeSleep(run, power) {
  const from = { yes: ['ac'], no: ['battery'], unknown: ['ac', 'battery'] }[power.state]
  const does = await Promise.all(from.map(name => gnomeSetting(run, name)))
  if (does.every(one => one === 'awake')) return { state: 'yes', why: 'own_desktop', fix: 'stop_sleep' }
  if (!does.every(one => one === 'sleeps')) return unknown('unreadable', 'stop_sleep')
  if (power.state === 'no') return no('on_battery')
  return no('idle', power.state === 'yes' ? 'keep_awake' : 'stop_sleep')
}

async function linuxSleep({ run, uid, kernel, power }) {
  if (/microsoft/i.test(await readFile(kernel, 'utf8').catch(() => ''))) return unknown('unreadable')
  const [targets, manager, screen, person, environment] = await Promise.all([
    run('systemctl', ['show', ...SLEEPS, '--property=LoadState']),
    run('loginctl', ['show-session', '--property=IdleAction']),
    run('systemctl', ['show', 'display-manager.service', '--property=ActiveState']),
    run('loginctl', ['show-user', String(uid), '--property=Display']),
    run('systemctl', ['--user', 'show-environment']),
  ])
  const loads = targets.failed ? [] : [...targets.stdout.matchAll(/^LoadState=(\S+)$/gm)].map(([, load]) => load)
  if (loads.length === SLEEPS.length && loads.every(load => load === 'masked')) return yes
  const idle = manager.failed ? null : valueOf('IdleAction', manager.stdout)
  const active = screen.failed ? null : valueOf('ActiveState', screen.stdout)
  if (!idle || !active) return unknown('unreadable')
  if (!AWAKE_WHEN_IDLE.has(idle)) return no('idle', 'stop_sleep')
  const display = person.failed ? null : valueOf('Display', person.stdout)
  const session = display ? await run('loginctl', ['show-session', display, '--property=Type', '--property=Desktop']) : null
  const type = session && !session.failed ? valueOf('Type', session.stdout) : null
  if (display === null || (session && !type) || environment.failed) return unknown('unreadable', 'stop_sleep')
  const graphical = GRAPHICAL.has(type)
  if (!graphical && active !== 'inactive') return unknown('login_screen', 'stop_sleep')
  const running = session ? valueOf('Desktop', session.stdout)?.toLowerCase().replace(/-(?:xorg|wayland)$/, '') : null
  const named = (valueOf('XDG_CURRENT_DESKTOP', environment.stdout) ?? '').split(':')
  if (graphical && named.includes('GNOME') && named.some(name => name.toLowerCase() === running)) return gnomeSleep(run, power)
  const hasNone = !graphical && !running && !DESKTOP_SIGNS.some(name => valueOf(name, environment.stdout))
  return hasNone ? yes : unknown('other_desktop', 'stop_sleep')
}

const orAbsent = (read, instead) => read.catch(error => {
  if (error.code === 'ENOENT') return instead
  throw error
})

async function holdsCrypt(device) {
  const at = await realpath(device)
  if ((await orAbsent(readFile(join(at, 'dm', 'uuid'), 'utf8'), '')).startsWith('CRYPT-')) return true
  const whole = await orAbsent(readFile(join(at, 'partition'), 'utf8').then(() => [dirname(at)]), [])
  const slaves = await orAbsent(readdir(join(at, 'slaves')), [])
  const below = await Promise.all([...whole, ...slaves.map(name => join(at, 'slaves', name))].map(holdsCrypt))
  return below.includes(true)
}

const isUnder = (folder, mount) => folder === mount || folder.startsWith(mount.endsWith('/') ? mount : `${mount}/`)

async function mountIsEncrypted(fields, sys) {
  const byNumber = join(sys, 'dev', 'block', fields[2])
  if (await orAbsent(realpath(byNumber), null)) return holdsCrypt(byNumber)
  const source = fields[fields.indexOf('-') + 2]
  return source?.startsWith('/') ? holdsCrypt(join(sys, 'class', 'block', basename(await realpath(source)))) : null
}

export async function isEncrypted({ folders = ['/', homedir()], mounts = MOUNTS, sys = SYS } = {}) {
  try {
    const table = (await readFile(mounts, 'utf8')).split('\n').map(line => line.split(' ')).filter(fields => fields[4])
      .map(fields => ({ fields, at: fields[4].replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8))) }))
    const answers = await Promise.all(folders.map(async folder => {
      const real = await realpath(folder)
      const [mount] = table.filter(({ at }) => isUnder(real, at)).toReversed().toSorted((one, other) => other.at.length - one.at.length)
      return mount ? mountIsEncrypted(mount.fields, sys).catch(() => null) : null
    }))
    return answers.includes(true) || (answers.includes(null) ? null : false)
  } catch {
    return null
  }
}

async function linuxRestart(comes, encrypted) {
  const line = COMES_BACK[comes] ?? no('by_hand')
  if (line.state !== 'yes') return line
  const waits = await encrypted()
  if (waits === null) return unknown('unreadable')
  return waits ? unknown('encrypted') : yes
}

export function hubMark(home) {
  const store = hubStore(home)
  try {
    const live = store.live()
    return JSON.stringify([store.settings().on, live?.pid, live?.address])
  } catch {
    return null
  }
}

const COMES_BACK = { yes, at_sign_in: no('at_sign_in', 'start_after_restart'), unknown: unknown('unreadable') }

function nameOfUser() {
  try {
    return userInfo().username || null
  } catch {
    return null
  }
}

export async function staysOnOf({ home, platform = process.platform, run = quiet, service = hubServiceOf(home, hubStore(home), { platform, run }), uid = process.getuid?.(), user = nameOfUser(), hub = () => foundAgain(hubStore(home).live() ?? undefined), supplies = SUPPLIES, kernel = KERNEL, on = () => hubStore(home).settings().on, encrypted = () => isEncrypted({ folders: ['/', homedir(), home.home] }) }) {
  if (platform !== 'darwin' && platform !== 'linux') return null
  const [comes, isOn] = [await service.comesBack(), on()]
  if (platform === 'darwin') {
    const [settings, drawn] = await Promise.all([run('pmset', ['-g']), run('pmset', ['-g', 'ps'])])
    const { power, battery } = macPower(drawn)
    return { sleep: await macSleep(settings, power, { run, hub }), restart: !isOn ? no('hub_off') : comes === 'by_hand' ? no('by_hand') : await macRestart({ run, user }), power, battery }
  }
  const { power, battery } = await linuxPower(supplies)
  return { sleep: await linuxSleep({ run, uid, kernel, power }), restart: isOn ? await linuxRestart(comes, encrypted) : no('hub_off'), power, battery }
}

export async function changeStaysOn(action, { look, run = quiet, uid = process.getuid?.() }) {
  const { line, command, refused, isDone = isYes } = CHANGES[action]
  const before = (await look())?.[line]
  if (isDone(before)) return { ok: true }
  if (before?.fix !== action) return { ok: false, reason: 'not_changed' }
  const { failed } = await run(...command(uid))
  return isDone((await look())?.[line]) ? { ok: true } : { ok: false, reason: failed ? refused : 'not_changed' }
}

export function watchStaysOn({ look, onChange = () => {}, open = async () => true, hub = () => null, everyMs = EVERY_MS, againMs = AGAIN_MS, now = Date.now }) {
  let latest = null
  let answeredAt = -Infinity
  let nextAt = -Infinity
  let looking = null
  let seen = hub()

  function refresh() {
    nextAt = now() + everyMs
    const once = async () => {
      const before = JSON.stringify(latest)
      const mark = hub()
      if (mark !== seen) latest = null
      seen = mark
      const isOpen = await open().catch(() => null)
      if (isOpen === null) nextAt = now() + againMs
      else try {
        latest = isOpen ? await look() : null
        answeredAt = now()
      } catch {
        latest = null
        nextAt = now() + againMs
      }
      if (looking === mine) looking = null
      if (JSON.stringify(latest) !== before) onChange()
    }
    const mine = looking ? looking.then(once) : once()
    looking = mine
    return mine
  }

  return {
    report() {
      if (Math.abs(now() - answeredAt) >= KEPT_MS) latest = null
      if (!looking && (hub() !== seen || now() >= nextAt || nextAt - now() > everyMs)) void refresh()
      return latest && hub() === seen ? { staysOn: latest } : {}
    },
    refresh,
    latest: () => latest,
    again() { nextAt = -Infinity },
    looking: () => looking,
  }
}
