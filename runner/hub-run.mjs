import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { constants } from 'node:os'
import { join } from 'node:path'
import { sameStart, startMark } from './home.mjs'
import { byCode, hubOf, starting } from './hub-guest.mjs'
import { hubUse } from './hub-join.mjs'
import { openNear } from './hub-near.mjs'
import { endTree } from './launch.mjs'
import { plain } from './proxy-wire.mjs'
import { openSource, settingsOfPerson } from './source.mjs'

const GRACE_MS = 3000
const OWN_SESSION = /^\d+-[0-9a-f]{16}$/

export function claimSessions(home) {
  home.ensure()
  mkdirSync(home.sessions, { recursive: true, mode: 0o700 })
  for (const name of readdirSync(home.sessions)) if (OWN_SESSION.test(name) && !sameStart(name)) rmSync(join(home.sessions, name), { recursive: true, force: true })
  const own = join(home.sessions, startMark(process.pid))
  mkdirSync(own, { recursive: true, mode: 0o700 })
  return own
}

function givesSettings(args) {
  const end = args.indexOf('--')
  return (end < 0 ? args : args.slice(0, end)).some(arg => arg === '--settings' || arg.startsWith('--settings='))
}

function runs(program, args, env) {
  const child = spawn(program, args, { stdio: 'inherit', env })
  const pass = signal => endTree(child, GRACE_MS, signal)
  const ears = [...['SIGINT', 'SIGQUIT'].map(signal => [signal, () => {}]), ...['SIGTERM', 'SIGHUP'].map(signal => [signal, () => pass(signal)])]
  for (const [signal, heard] of ears) process.on(signal, heard)
  return new Promise((ok, no) => {
    child.once('error', no)
    child.once('exit', (code, signal) => ok(code ?? 128 + constants.signals[signal]))
  }).finally(() => { for (const [signal, heard] of ears) process.off(signal, heard) })
}

export async function hubRun(home, [name, ...args], print, { network, program, guide, command, platform = process.platform, limits, managed }) {
  const no = line => { print(line); return 1 }
  if (name === 'codex') {
    const use = hubUse(home).read()
    if (byCode(use)) return no('Legan can’t start Codex through a teammate’s hub yet. Use Codex with your own account on this computer.')
    if (use) return no(`Legan can’t start Codex through a hub yet. To set it up by hand, first stop using the hub in Legan (Router). Legan’s own work on this computer then no longer uses that hub. Then allow this computer on the hub with ${command('allow')}, and follow the steps for Codex: ${guide}`)
    return no(`Legan can’t start Codex through a hub yet. Use ${command('allow')} on the hub, then follow the steps for Codex: ${guide}`)
  }
  if (platform === 'win32') return no(`Legan can’t start Claude Code through a hub on Windows yet. You can do it by hand: ${guide}`)
  if (givesSettings(args)) return no('Legan passes the hub to Claude Code with --settings, and Claude Code takes that only once. Put your settings in a settings file of Claude Code, then run this again without --settings.')
  const use = hubUse(home).read()
  if (!use) return no(`This computer uses no hub yet. Choose one for it in Legan (Router), under Computers, then run this again. The steps: ${guide}`)
  const door = await openNear({ home, join: use.join, kind: null, session: true, network, limits })
  let folder = null
  const clear = () => { if (folder) rmSync(folder, { recursive: true, force: true }) }
  process.once('exit', clear)
  try {
    if (!await door.answers()) return no(byCode(use) ? `${starting(hubOf(use))} can’t be reached. Check that Tailscale runs on this computer, and ask the hub’s owner to check that it is turned on, then run this again.` : `The hub on ${plain(use.name)} can’t be reached. Check that it is turned on there, and that Tailscale runs on both computers, then run this again.`)
    folder = claimSessions(home)
    const source = openSource(door, { sources: folder, session: true, loads: [settingsOfPerson(), join('.claude', 'settings.local.json')], ...(managed !== undefined && { managed }) })
    const settings = source.settings({ disableAgentView: true })
    return await runs(program, ['--settings', settings, ...args], source.env(process.env))
  } catch (error) {
    if (error.code === 'ENOENT') return no('Claude Code wasn’t found on this computer. Install it, or open a terminal in which “claude” starts, then run this again.')
    return no(error.code ? `Claude Code couldn’t be started (${error.code}).` : error.message)
  } finally {
    clear()
    process.off('exit', clear)
    await door.close()
  }
}
