import { existsSync, lstatSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { firstPart } from './cut.mjs'
import { WINDOWS } from './launch.mjs'
import { redact } from './redact.mjs'

const real = path => { try { return realpathSync(path) } catch { return null } }
const folder = () => join(homedir(), '.local', 'bin')
const launcherIn = home => join(home, 'bin', WINDOWS ? 'legan.cmd' : 'legan')

function spelledOut(launcher) {
  if (WINDOWS) return `& "${launcher.replace(homedir(), '$HOME')}"`
  const short = launcher.startsWith(`${homedir()}/`) ? `~${launcher.slice(homedir().length)}` : launcher
  return /^[\w./~-]+$/.test(short) ? short : `'${launcher.replaceAll("'", `'\\''`)}'`
}

export function checkName(command, secrets) {
  const shown = redact(command, secrets)
  return shown.length > 80 ? `${firstPart(shown, 79)}…` : shown
}

export const anywhere = platform => platform === 'win32' ? '& "$env:USERPROFILE\\.legan\\bin\\legan.cmd"' : '~/.legan/bin/legan'
export const ANYWHERE = anywhere(process.platform)

export function linkCommand(home, path = process.env.PATH ?? '') {
  const launcher = launcherIn(home)
  const marker = join(home, 'command')
  if (WINDOWS || !existsSync(launcher)) return
  const places = path.split(delimiter).filter(Boolean)
  const link = join(folder(), 'legan')
  const owned = statSync(folder(), { throwIfNoEntry: false })?.uid === process.getuid()
  if (owned && places.some(place => real(place) === real(folder())) && !lstatSync(link, { throwIfNoEntry: false })) {
    try { symlinkSync(launcher, link) } catch {}
  }
  const found = places.map(place => real(join(place, 'legan'))).find(Boolean)
  if (found && found === real(launcher)) writeFileSync(marker, 'legan\n', { mode: 0o600 })
  else rmSync(marker, { force: true })
}

export function leganHere(home = process.env.LEGAN_HOME) {
  if (!home || !existsSync(launcherIn(home))) return 'legan'
  const linked = existsSync(join(home, 'command')) && readFileSync(join(home, 'command'), 'utf8').trim() === 'legan'
  return linked && real(join(folder(), 'legan')) === real(launcherIn(home)) ? 'legan' : spelledOut(launcherIn(home))
}

export const usage = text => text.replace(/^( *)legan /gm, `$1${leganHere()} `)
