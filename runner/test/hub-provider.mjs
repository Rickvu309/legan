import { once } from 'node:events'
import { randomInt, randomUUID } from 'node:crypto'
import { createServer, request } from 'node:http'
import { createServer as tcp } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { within } from './clock.mjs'

export async function waitEvent(stream, event, label, ms = 20_000) {
  const stop = new AbortController()
  const options = { signal: stop.signal }
  const ended = () => { throw new Error(`The stream ended while waiting for ${label}`) }
  try {
    if (stream.closed || stream.destroyed || (event === 'data' && stream.readableEnded)) ended()
    const events = [once(stream, event, options), once(stream, 'close', options).then(ended)]
    if (event === 'data') events.push(once(stream, 'end', options).then(ended))
    return await within(ms, Promise.race(events), label)
  } finally {
    stop.abort()
  }
}

export async function firstOutput(child, label, ms) {
  const failed = error => child.stdout.destroy(error)
  child.once('error', failed)
  try {
    return await waitEvent(child.stdout, 'data', label, ms)
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    throw new Error(`Waiting for ${label} failed. Exit: ${child.exitCode}, signal: ${child.signalCode}`, { cause: error })
  } finally {
    child.off('error', failed)
  }
}

export const HUBS_SAY = 'The hub doesn’t answer this address.'

export const WITH_ME = `--import=data:text/javascript,${encodeURIComponent(`setInterval(() => { try { process.kill(${process.pid}, 0) } catch { process.exit() } }, 500).unref()`)}`

export const listen = (server, port = 0) => new Promise((ok, no) => {
  server.once('error', no)
  server.listen(port, '127.0.0.1', () => ok(server.address().port))
})

export async function freePort() {
  let last
  const deadline = performance.now() + 20_000
  for (let tries = 0; tries < 100 && performance.now() < deadline; tries++) {
    const probe = tcp()
    const port = randomInt(20_000, 32_000)
    try {
      await within(10_000, listen(probe, port), `opening the test port ${port}`)
      return port
    } catch (error) {
      if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error
      last = error
    } finally {
      if (probe.listening) await within(10_000, new Promise(ok => probe.close(ok)), `closing the test port ${port}`)
    }
  }
  throw new Error('Could not find a free port for the test hub', { cause: last })
}

export const hubPort = () => randomInt(24_000, 32_000)

export async function startOnFreePort(hub, choose) {
  for (let tries = 0; tries < 50; tries++) {
    if (tries % 10 === 0) choose(hubPort())
    if (tries) await sleep(30)
    else await hub.start()
    if (hub.address()) return hub.address()
  }
  await hub.close({ waitMs: 0 })
  throw new Error('The test hub found no free port')
}

export async function bytesOf(stream) {
  const pieces = []
  for await (const piece of stream) pieces.push(piece)
  return Buffer.concat(pieces)
}

export async function standInProvider(t, answer = (_, res) => res.end('{}'), own = `/${randomUUID()}`) {
  const requests = []
  const provider = { requests, answer }
  const server = createServer(async (req, res) => {
    const raw = req.url ?? '/'
    const path = raw.split('?')[0]
    if (path !== own && !path.startsWith(`${own}/`)) {
      try { t.diagnostic(`stand-in ${req.method} ${raw} ${Object.keys(req.headers).join(',')} ${server.address()?.port ?? ''}`) } catch {}
      res.writeHead(404)
      req.resume()
      res.end()
      return
    }
    const seen = { method: req.method, path: raw.slice(own.length) || '/', headers: req.headers, body: null, left: false }
    res.on('close', () => { seen.left = !res.writableFinished })
    requests.push(seen)
    try {
      if (!provider.holdsBody) seen.body = await bytesOf(req)
      await provider.answer(req, res, seen)
    } catch {
      res.destroy()
    }
  })
  provider.address = `http://127.0.0.1:${await listen(server)}${own}`
  t.after(() => new Promise(ok => { server.close(ok); server.closeAllConnections() }))
  return provider
}

export function begin(port, { method = 'POST', path = '/v1/messages', headers = {}, host = '127.0.0.1' } = {}) {
  const req = request({ host, port, method, path, headers, agent: false })
  req.on('error', () => {})
  const answered = waitEvent(req, 'response', `the hub to answer ${method} ${path}`).then(([res]) => res)
  answered.catch(() => req.destroy())
  return { req, answered }
}

export async function ask(port, { body, ...options } = {}) {
  const { req, answered } = begin(port, options)
  req.end(body)
  const res = await answered
  return { status: res.statusCode, headers: res.headers, body: await bytesOf(res) }
}
