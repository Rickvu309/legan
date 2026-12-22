import { spawn } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path'

export const WINDOWS = process.platform === 'win32'
const EXTENSIONS = ['.exe', '.com', '.cmd', '.bat']
const SHIM_TARGET = /"%~?dp0%?\\([^"]+)"\s+%\*/g
const SCRIPT = /\.(c|m)?js$/i

const isFile = path => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export function searchDirs(env = process.env) {
  const path = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? ''
  return [...path.split(delimiter).filter(Boolean), join(homedir(), '.local', 'bin')]
}

function find(command, env) {
  const candidates = extname(command) ? [command] : EXTENSIONS.map(ext => command + ext)
  if (isAbsolute(command) || command.includes('\\') || command.includes('/')) {
    return candidates.map(c => resolve(c)).find(isFile) ?? null
  }
  for (const dir of searchDirs(env)) {
    const hit = candidates.map(c => join(dir, c)).find(isFile)
    if (hit) return hit
  }
  return null
}

export function shimTarget(shim) {
  const text = readFileSync(shim, 'utf8')
  const targets = [...text.matchAll(SHIM_TARGET)].map(m => m[1])
  const target = targets.at(-1)
  return target ? join(dirname(shim), target) : null
}

export function resolveCommand(command, { env = process.env } = {}) {
  if (!WINDOWS) return { file: command, prefix: [], identity: command }
  const found = find(command, env)
  if (!found) return null
  const ext = extname(found).toLowerCase()
  if (ext === '.exe' || ext === '.com') return { file: found, prefix: [], identity: found }
  if (ext !== '.cmd' && ext !== '.bat') return null
  const target = shimTarget(found)
  if (!target || !existsSync(target)) return null
  if (/\.(exe|com)$/i.test(target)) return { file: target, prefix: [], identity: target }
  if (SCRIPT.test(target)) return { file: process.execPath, prefix: [target], identity: target }
  return null
}

export function launch(command, args, options = {}) {
  const resolved = resolveCommand(command, options)
  if (!resolved) return null
  const child = spawn(resolved.file, [...resolved.prefix, ...args], { ...options, windowsHide: true, shell: false })
  return { child, identity: resolved.identity }
}

export function endTree(child, graceMs, signal = 'SIGTERM') {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  if (WINDOWS) {
    killTree(child.pid)
    return
  }
  child.kill(signal)
  setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }, graceMs).unref()
}

export function killTree(pid) {
  return new Promise(ok => {
    const taskkill = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    taskkill.once('error', () => ok(false))
    taskkill.once('close', code => ok(code === 0))
  })
}
