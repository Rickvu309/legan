import { spawn } from 'node:child_process'
import { Socket } from 'node:net'
import { bootOf, family, signalTo, startOf } from './family.mjs'
import { helperOf, withHelper, writeReceipt } from './inside.mjs'

const WINDOWS = process.platform === 'win32'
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
  if (runner.destroyed && order?.receipt) writeReceipt(order.receipt, { mark: order.mark, left })
  say({ ended: { code: null, signal: null, ms, left, ...result } })
  if (runner.destroyed) process.exit(0)
  setTimeout(() => process.exit(0), 1000)
  runner.end(() => process.exit(0))
}

function stop() {
  if (stopping || over) return
  stopping = true
  if (!child?.pid) return finish({ signal: 'SIGKILL' })
  if (order.stopSignal && !WINDOWS) child.kill(order.stopSignal)
  if (order.stopSignal && !WINDOWS && order.graceMs) setTimeout(() => finish({ signal: 'SIGKILL' }), order.graceMs)
  else finish({ signal: 'SIGKILL' })
}

function begin(asked) {
  order = asked
  const { file, args, cwd, env, mark, helped, receipt } = order
  if (!WINDOWS) kept = family(process.pid, mark)
  began = performance.now()
  try {
    child = spawn(file, helped ? withHelper(args) : args, { cwd, env, stdio: ['inherit', 'inherit', 'inherit', ...(helped ? ['pipe', 'pipe'] : [])], detached: !WINDOWS, windowsHide: true })
  } catch (error) {
    return finish({ error: error.message })
  }
  child.once('error', error => finish({ error: error.message }))
  if (!child.pid) return
  if (helped) kept.helpedBy(helperOf(child.stdio[3], child.stdio[4]))
  child.once('exit', (code, signal) => finish({ code, signal }))
  say({ kept: { pid: process.pid, started: startOf(process.pid), ...(!WINDOWS && { boot: bootOf() }), mark, helped, receipt, child: { pid: child.pid, started: startOf(child.pid) } } })
  if (kept) void look()
}

for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(name, stop)
runner.on('error', () => {}).on('close', stop)
let heard = ''
runner.setEncoding('utf8').on('data', text => {
  const lines = (heard + text).split('\n')
  heard = lines.pop()
  for (const line of lines) {
    const message = JSON.parse(line)
    if (message.start) begin(message.start)
    else stop()
  }
})
