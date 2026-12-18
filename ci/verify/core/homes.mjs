import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const SERVICE_FILES = ['.config/systemd/user/legan-runner.service', 'Library/LaunchAgents/app.legan.runner.plist']

export const isThrowawayHome = home => {
  const legan = join(home, '.legan')
  return existsSync(legan) && lstatSync(legan).isDirectory()
}

export function throwawayHomes(root) {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => join(root, entry.name))
    .filter(isThrowawayHome)
    .sort()
}

export function processes() {
  const out = execFileSync('ps', process.platform === 'linux' ? ['-eww', '-o', 'pid=,args='] : ['-axww', '-o', 'pid=,args='], { encoding: 'utf8', maxBuffer: 2 ** 26 })
  return out.split('\n').map(line => /^\s*(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, pid, args]) => ({ pid: Number(pid), args }))
}

function environment(pid) {
  if (process.platform === 'linux') {
    try {
      return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').filter(Boolean)
    } catch {
      return []
    }
  }
  try {
    return execFileSync('ps', ['-Eww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\s+/).filter(word => /^[A-Z_][A-Z0-9_]*=/.test(word))
  } catch {
    return []
  }
}

const pointsAt = (value, dir) => value.split(':').some(part => part === dir || part.startsWith(`${dir}/`))

export function processesUnder(dir) {
  return processes()
    .filter(p => p.pid !== process.pid)
    .filter(p => p.args.includes(`${dir}/`) || environment(p.pid).some(entry => pointsAt(entry.slice(entry.indexOf('=') + 1), dir)))
    .map(p => p.pid)
}
