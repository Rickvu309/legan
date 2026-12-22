import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromeStopper } from '../../app/scripts/chrome.mjs'

function socket(url) {
  const ws = new WebSocket(url)
  let seq = 0
  const pending = new Map()
  const listeners = new Map()
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.method) for (const listener of listeners.get((message.sessionId ?? '') + ' ' + message.method) ?? []) listener(message.params)
    const waiting = message.id && pending.get(message.id)
    if (!waiting) return
    pending.delete(message.id)
    if (message.error) waiting.no(new Error(`${waiting.method}: ${message.error.message}`))
    else waiting.ok(message.result)
  })
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
    const id = ++seq
    pending.set(id, { ok, no, method })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  const on = (sessionId, method, listener) => {
    const key = (sessionId ?? '') + ' ' + method
    listeners.set(key, [...(listeners.get(key) ?? []), listener])
  }
  const opened = new Promise((ok, no) => {
    ws.addEventListener('open', ok, { once: true })
    ws.addEventListener('error', no, { once: true })
  })
  return { ws, send, on, opened }
}

async function tab(conn, { width = 1440, height = 900 } = {}) {
  const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (method, params) => conn.send(method, params, sessionId)
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result?.value
  }
  const on = (method, listener) => conn.on(sessionId, method, listener)
  const close = () => conn.send('Target.closeTarget', { targetId }).catch(() => {})
  return { send, evaluate, on, close, targetId }
}

export async function ownChrome(chromePath) {
  const profile = mkdtempSync(join(tmpdir(), 'legan-bench-app-'))
  const args = ['--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--hide-scrollbars', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--window-size=1440,900', '--user-data-dir=' + profile, 'about:blank']
  const chrome = spawn(chromePath, args, { stdio: ['ignore', 'ignore', 'pipe'] })
  const stop = chromeStopper(chrome, profile)
  const url = await new Promise((ok, no) => {
    let log = ''
    chrome.stderr.on('data', d => {
      log += d
      const match = log.match(/DevTools listening on (ws:\/\/\S+)/)
      if (match) ok(match[1])
    })
    chrome.once('exit', code => no(new Error(`Chrome exited with ${code}\n${log}`)))
  })
  const conn = socket(url)
  await conn.opened
  const kill = () => chrome.exitCode == null && chrome.signalCode == null && chrome.kill('SIGKILL')
  process.once('exit', kill)
  return {
    tab: options => tab(conn, options),
    close: async () => {
      process.off('exit', kill)
      conn.ws.close()
      await stop()
    },
  }
}

export async function sharedChrome(endpoint) {
  const { webSocketDebuggerUrl } = await fetch(`${endpoint}/json/version`).then(r => r.json())
  const conn = socket(webSocketDebuggerUrl)
  await conn.opened
  return { tab: options => tab(conn, options), close: async () => conn.ws.close() }
}
