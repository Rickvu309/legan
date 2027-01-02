import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ENDING_MS, endLeft, markOf } from './family.mjs'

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

const SLACK_MS = 50
const ENDS_LEFT = (pid, from, until) => `
$from = [DateTimeOffset]::FromUnixTimeMilliseconds(${from}).UtcDateTime
$until = [DateTimeOffset]::FromUnixTimeMilliseconds(${until}).UtcDateTime
$known = @{ ${pid} = @($from, $until) }
foreach ($round in 1..10) {
  $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate | Where-Object CreationDate
  $found = @{}
  do {
    $more = $false
    foreach ($one in $all) {
      $id = [int]$one.ProcessId
      $parent = [int]$one.ParentProcessId
      $at = $one.CreationDate.ToUniversalTime()
      if ($found.ContainsKey($id) -or $id -eq ${pid} -or !$known.ContainsKey($parent) -or $at -lt $known[$parent][0] -or $at -gt $known[$parent][1]) { continue }
      $found[$id] = $at
      $known[$id] = @($at, [DateTime]::MaxValue)
      $more = $true
    }
  } while ($more)
  if (!$found.Count) { exit 0 }
  foreach ($id in $found.Keys) {
    try {
      $process = [Diagnostics.Process]::GetProcessById($id)
      $null = $process.Handle
      if ([Math]::Abs(($process.StartTime.ToUniversalTime() - $found[$id]).TotalMilliseconds) -lt 10) { $process.Kill() }
    } catch {}
    $known[$id] = @($found[$id], [DateTime]::UtcNow)
  }
}
exit 1`

function endLeftOf(pid, from, until) {
  return new Promise(ok => {
    const shell = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', ENDS_LEFT(pid, from - SLACK_MS, until + SLACK_MS)], { windowsHide: true, stdio: 'ignore', timeout: ENDING_MS })
    shell.once('error', () => ok(false))
    shell.once('close', code => ok(code === 0))
  })
}

const KEEPER = fileURLToPath(new URL('./keeper.mjs', import.meta.url))
const DRAIN_MS = 2000

export function keep({ file, args, cwd, env, helped = false, receipts = null, stdin = 'ignore', stopSignal = null, graceMs = 0, endingMs = ENDING_MS, onKept = () => {}, use = null, alone = null, clears = null }) {
  const own = Object.fromEntries(['PATH', 'SystemRoot'].filter(name => process.env[name]).map(name => [name, process.env[name]]))
  const child = spawn(process.execPath, [KEEPER], { cwd: dirname(KEEPER), env: own, stdio: alone ? ['ignore', 'ignore', 'ignore', 'pipe'] : [stdin, 'pipe', 'pipe', 'pipe'], detached: !WINDOWS, windowsHide: true })
  const line = child.stdio[3]
  const tell = message => { if (line.writable) line.write(`${JSON.stringify(message)}\n`) }
  for (const pipe of [child.stdin, line]) pipe?.on('error', () => {})
  if (alone) for (const held of [child, line]) held.unref()
  const mark = randomUUID()
  const receipt = helped && receipts ? join(receipts, mark) : null
  let record = { mark, helped, receipt }
  let report = null
  const failed = new Promise(ok => { child.once('error', error => ok({ code: null, signal: null, ms: 0, left: 0, error: error.message })) })
  const take = ({ kept, ended }) => {
    if (kept) onKept(record = kept)
    if (ended) report = ended
  }
  let said = ''
  line.setEncoding('utf8').on('data', text => {
    const lines = (said + text).split('\n')
    said = lines.pop()
    for (const one of lines) take(JSON.parse(one))
  })
  const heard = new Promise(ok => { line.once('close', ok) })
  const exited = new Promise(ok => { child.once('exit', ok) })
  const ended = Promise.race([failed, Promise.all([exited, heard]).then(async () => {
    return report ?? { code: null, signal: 'SIGKILL', ms: null, left: await endLeft(record, 0) }
  })])
  let limit = null
  const stop = ({ hard = false } = {}) => {
    tell({ stop: true, ...(hard && { hard }) })
    limit ??= setTimeout(() => WINDOWS ? killTree(child.pid) : child.kill('SIGKILL'), graceMs + endingMs)
  }
  void ended.finally(() => { limit ??= 0; clearTimeout(limit) })
  tell({ start: { file, args, cwd, env: { ...env, ...markOf(mark) }, mark, helped, receipt, stopSignal, graceMs, ...(clears && { clears }), ...(use && { use }), ...(alone && { alone }) } })
  return { child, ended, stop, leave: () => tell({ leave: true }) }
}

function onWindows(command, args, { cwd, env }) {
  const from = Date.now()
  const launched = launch(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
  if (!launched) return null
  const { child, identity } = launched
  child.stdin.on('error', () => {})
  const closed = new Promise(ok => child.once('error', error => ok({ code: null, error: error.message })).once('close', code => ok({ code })))
  async function endNow() {
    child.kill()
    await endLeftOf(child.pid, from, Date.now())
    setTimeout(() => { for (const stream of [child.stdout, child.stderr]) stream.destroy() }, DRAIN_MS).unref()
  }
  return { child, identity, closed, stop: ({ hard = false } = {}) => {
    if (child.exitCode !== null || child.signalCode !== null || child.killed) return
    void (hard ? endNow() : killTree(child.pid))
  } }
}

export function startKept(command, args, options) {
  if (WINDOWS) return onWindows(command, args, options)
  const kept = keep({ ...options, file: command, args, stdin: 'pipe' })
  return { child: kept.child, identity: null, closed: drained(kept), stop: kept.stop }
}

export async function drained({ child, ended }) {
  const closed = Promise.all([child.stdout, child.stderr].map(stream => stream.closed || new Promise(ok => { stream.once('close', ok) })))
  const result = await ended
  const cut = setTimeout(() => { for (const stream of [child.stdout, child.stderr]) stream.destroy() }, DRAIN_MS)
  await closed
  clearTimeout(cut)
  return result
}
