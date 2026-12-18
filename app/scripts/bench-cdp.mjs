import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function serve(file) {
  const body = readFileSync(file)
  return new Promise(ok => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(body)
    })
    server.listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${server.address().port}/index.html` }))
  })
}

const pinnable = () => process.platform === 'linux' && spawnSync('taskset', ['-V']).status === 0

export async function launch(chromePath, { cores = '0-3' } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'legan-bench-profile-'))
  const args = ['--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--hide-scrollbars', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--window-size=1440,900', '--user-data-dir=' + profile, 'about:blank']
  const pinned = cores && pinnable()
  const chrome = pinned ? spawn('taskset', ['-c', cores, chromePath, ...args], { stdio: ['ignore', 'ignore', 'pipe'] }) : spawn(chromePath, args, { stdio: ['ignore', 'ignore', 'pipe'] })
  const wsUrl = await new Promise((ok, no) => {
    let log = ''
    chrome.stderr.on('data', d => {
      log += d
      const match = log.match(/DevTools listening on (ws:\/\/\S+)/)
      if (match) ok(match[1])
    })
    chrome.once('exit', code => no(new Error(`Chrome exited with ${code}\n${log}`)))
  })
  const port = new URL(wsUrl).port
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json())
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((ok, no) => {
    ws.addEventListener('open', ok, { once: true })
    ws.addEventListener('error', no, { once: true })
  })
  let seq = 0
  const pending = new Map()
  const listeners = new Map()
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.method) for (const listener of listeners.get(message.method) ?? []) listener(message.params)
    const waiting = message.id && pending.get(message.id)
    if (!waiting) return
    pending.delete(message.id)
    if (message.error) waiting.no(new Error(message.error.message))
    else waiting.ok(message.result)
  })
  const send = (method, params = {}) => new Promise((ok, no) => {
    const id = ++seq
    pending.set(id, { ok, no })
    ws.send(JSON.stringify({ id, method, params }))
  })
  const on = (method, listener) => listeners.set(method, [...(listeners.get(method) ?? []), listener])
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result?.value
  }
  const kill = () => {
    if (chrome.exitCode == null && chrome.signalCode == null) chrome.kill('SIGKILL')
  }
  process.once('exit', kill)
  const close = async () => {
    await Promise.race([send('Browser.close').catch(() => {}), new Promise(r => setTimeout(r, 2000))])
    ws.close()
    kill()
    await new Promise(r => setTimeout(r, 300))
    rmSync(profile, { recursive: true, force: true })
  }
  return { send, on, evaluate, close, pinned: Boolean(pinned) }
}
