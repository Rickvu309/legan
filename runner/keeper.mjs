import { spawn } from 'node:child_process'
import { Socket } from 'node:net'
import { bootOf, family, signalTo, startOf } from './family.mjs'
import { clearAllBut, dropUse, layIn, takeUse } from './in-use.mjs'
import { helperOf, withHelper, writeReceipt } from './inside.mjs'

const WINDOWS = process.platform === 'win32'
const MOST_BYTES = 256 * 1024
const SAID_MS = 500
const LOOK_MS = process.platform === 'darwin' ? 1000 : 250
const runner = new Socket({ fd: 3, readable: true, writable: true })
const say = message => { if (!runner.destroyed && runner.writable) runner.write(`${JSON.stringify(message)}\n`) }
let kept = null
let order = null
let child = null
let began = 0
let over = false
let stopping = false
let looking = null

async function look() {
  await kept.look()
  if (!over) looking = setTimeout(look, LOOK_MS)
}

async function finish(result) {
  if (over) return
  over = true
  clearTimeout(looking)
  const ms = Math.round(performance.now() - began)
  const left = kept ? await kept.end() : 0
  if (left && child?.pid && child.exitCode === null && child.signalCode === null) signalTo(child.pid, 'SIGKILL')
  if (WINDOWS && child?.pid) await (await import('./launch.mjs')).killTree(child.pid)
  const lay = child?.pid && order.clears ? layIn(order.clears) : []
  if (child?.pid && order.clears) clearAllBut(order.clears)
  if (order?.use && !left) dropUse(order.use, order.mark)
  if (runner.destroyed && order?.receipt) writeReceipt(order.receipt, { mark: order.mark, left })
  say({ ended: { code: null, signal: null, ms, left, ...(lay.length && { lay }), ...result } })
  if (runner.destroyed) process.exit(0)
  setTimeout(() => process.exit(0), 1000)
  runner.end(() => process.exit(0))
}

function stop({ hard = false } = {}) {
  if (stopping || over) return
  stopping = true
  if (!child?.pid) return finish({ signal: 'SIGKILL' })
  if (hard) {
    child.kill('SIGKILL')
    return finish({ signal: 'SIGKILL' })
  }
  if (order.stopSignal && !WINDOWS) child.kill(order.stopSignal)
  if (order.stopSignal && !WINDOWS && order.graceMs) setTimeout(() => finish({ signal: 'SIGKILL' }), order.graceMs)
  else finish({ signal: 'SIGKILL' })
}

async function takes({ use, mark }) {
  try {
    const busy = await takeUse(use, mark, () => over)
    if (over && !busy) dropUse(use, mark)
    if (busy) finish({ busy })
  } catch {
    finish({ busy: 'unknown' })
  }
}

function hears({ input, lastMs, slowMs = Infinity, restMs = 0 }) {
  const parts = []
  const asked = performance.now()
  const end = () => setTimeout(() => child.stdin.end(), performance.now() - asked > slowMs ? restMs : 0)
  let bytes = 0
  child.stdin.on('error', () => {})
  if (!input) child.stdin.end()
  else child.stdin.write(`${JSON.stringify(input)}\n`)
  const closed = new Promise(ok => child.stdout.once('close', ok))
  child.stdout.on('error', () => {}).on('data', part => {
    bytes += part.length
    if (bytes > MOST_BYTES) return
    parts.push(part)
    if (input && Buffer.concat(parts).toString().split('\n').some(line => { try { return JSON.parse(line).id === input.id } catch { return false } })) end()
  })
  setTimeout(() => finish({ signal: 'SIGKILL' }), lastMs)
  return async () => {
    await Promise.race([closed, new Promise(ok => setTimeout(ok, SAID_MS))])
    return bytes > MOST_BYTES ? null : Buffer.concat(parts).toString()
  }
}

async function begin(asked) {
  order = asked
  if (order.use) await takes(order)
  if (over) return
  const { file, args, cwd, env, mark, helped, receipt, alone } = order
  if (!WINDOWS) kept = family(process.pid, mark)
  began = performance.now()
  try {
    child = spawn(file, helped ? withHelper(args) : args, { cwd, env, stdio: alone ? ['pipe', 'pipe', 'ignore'] : ['inherit', 'inherit', 'inherit', ...(helped ? ['pipe', 'pipe'] : [])], detached: !WINDOWS, windowsHide: true })
  } catch (error) {
    return finish({ error: error.message })
  }
  child.once('error', error => finish({ error: error.message }))
  if (!child.pid) return
  if (helped) kept.helpedBy(helperOf(child.stdio[3], child.stdio[4]))
  const heard = alone && hears(alone)
  child.once('exit', async (code, signal) => finish({ code, signal, ...(heard && { said: await heard() }) }))
  say({ kept: { pid: process.pid, started: startOf(process.pid), ...(!WINDOWS && { boot: bootOf() }), mark, helped, receipt, child: { pid: child.pid, started: startOf(child.pid) } } })
  if (kept) void look()
}

for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(name, () => stop())
runner.on('error', () => {}).on('close', () => { if (!order?.alone || !child) stop() })
let heard = ''
runner.setEncoding('utf8').on('data', text => {
  const lines = (heard + text).split('\n')
  heard = lines.pop()
  for (const line of lines) {
    const message = JSON.parse(line)
    if (message.start) void begin(message.start)
    else if (message.leave) { if (!child) void finish({ busy: 'leaving' }) }
    else stop(message)
  }
})
