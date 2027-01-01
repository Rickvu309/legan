import { createServer, request } from 'node:http'
import { request as secureRequest } from 'node:https'
import { closeSync, openSync } from 'node:fs'
import { lookup } from 'node:dns/promises'
import { connect } from 'node:net'
import { networkInterfaces } from 'node:os'
import { pipeline } from 'node:stream'
import { onInternet } from './grok-door.mjs'

const SOURCE_PORT = 18082
const INSTALL_PORT = 18083
const TRIES = 200

export const sharedRelay = (port, socket) => `(trap '' INT; exec /usr/bin/socat TCP-LISTEN:${port},bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/tmp/${socket}) </dev/null >/dev/null 2>&1 &
n=0; until /usr/bin/socat -u OPEN:/dev/null TCP:127.0.0.1:${port} 2>/dev/null; do n=$((n+1)); [ $n -lt ${TRIES} ] || exit 1; sleep 0.02; done
`

async function listener(server, folder, socket) {
  const root = openSync(folder, 'r')
  await new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(`/proc/self/fd/${root}/${socket}`, () => { server.off('error', fail); done() })
  }).catch(error => { closeSync(root); throw error })
  return () => {
    server.close(() => closeSync(root))
  }
}

export async function sharedSourceDoor(address, temp, path = '/responses') {
  const target = new URL(address)
  target.pathname = `${target.pathname.replace(/\/$/, '')}${path}`
  const count = path === '/v1/messages' ? `${path}/count_tokens` : null
  const sockets = new Set()
  const server = createServer((asked, response) => {
    const at = URL.parse(asked.url ?? '', 'http://127.0.0.1')
    if (asked.method !== 'POST' || (at?.pathname !== path && at?.pathname !== count)) return response.writeHead(403).end()
    const send = target.protocol === 'https:' ? secureRequest : request
    const headers = Object.fromEntries(['authorization', 'x-api-key', 'anthropic-version', 'anthropic-beta', 'content-type', 'accept', 'content-length'].filter(name => asked.headers[name] !== undefined).map(name => [name, asked.headers[name]]))
    const requestUrl = new URL(target)
    if (at.pathname === count) requestUrl.pathname += '/count_tokens'
    requestUrl.search = at.search
    const outward = send(requestUrl, { method: 'POST', headers, agent: false }, received => {
      response.writeHead(received.statusCode, Object.fromEntries(['content-type', 'content-length', 'retry-after'].filter(name => received.headers[name] !== undefined).map(name => [name, received.headers[name]])))
      pipeline(received, response, () => {})
    })
    outward.on('error', () => { if (response.headersSent) response.destroy(); else response.writeHead(502).end() })
    response.on('close', () => outward.destroy())
    asked.pipe(outward)
  })
  server.on('connection', socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  const close = await listener(server, temp, 'legan-model.sock')
  return {
    address: `http://127.0.0.1:${SOURCE_PORT}`,
    start: sharedRelay(SOURCE_PORT, 'legan-model.sock'),
    close() { close(); for (const socket of sockets) socket.destroy() },
  }
}

export async function sharedInstallDoor(temp) {
  const sockets = new Set()
  const host = new Set(Object.values(networkInterfaces()).flat().map(({ address }) => address))
  const keep = socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    return socket
  }
  const addressOf = async name => {
    const found = await lookup(name, { all: true })
    if (!found.length || found.some(({ address }) => host.has(address) || !onInternet(address))) throw new Error('The package address is not on the internet.')
    return found[0].address
  }
  const server = createServer(async (asked, response) => {
    const at = URL.parse(asked.url ?? '')
    if (!at || at.protocol !== 'http:' || at.port || at.username || at.password) return response.writeHead(403).end()
    let address
    try { address = await addressOf(at.hostname.replace(/^\[|\]$/g, '')) } catch { return response.writeHead(403).end() }
    const { connection: _connection, 'proxy-authorization': _signIn, 'proxy-connection': _proxy, ...headers } = asked.headers
    const sent = request({ host: address, port: 80, path: at.pathname + at.search, method: asked.method, headers: { ...headers, host: at.host }, agent: false }, read => {
      response.writeHead(read.statusCode, read.headers)
      pipeline(read, response, () => {})
    })
    sent.on('socket', keep)
    sent.on('error', () => { if (response.headersSent) response.destroy(); else response.writeHead(502).end() })
    response.on('close', () => sent.destroy())
    asked.pipe(sent)
  })
  server.on('connection', keep)
  server.on('connect', async ({ url }, client, head) => {
    const [, name] = /^(\[[\da-f:]+\]|[\w.-]+):443$/i.exec(url ?? '') ?? []
    let address
    try { if (name) address = await addressOf(name.replace(/^\[|\]$/g, '')) } catch {}
    if (!address || client.destroyed) return client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    client.on('error', () => client.destroy())
    const serverSide = keep(connect({ host: address, port: 443 }))
    serverSide.on('error', () => client.destroy())
    client.on('close', () => serverSide.destroy())
    serverSide.once('connect', () => {
      client.write('HTTP/1.1 200 Connection established\r\n\r\n')
      if (head.length) serverSide.write(head)
      serverSide.pipe(client)
      client.pipe(serverSide)
    })
  })
  const close = await listener(server, temp, 'legan-install.sock')
  const at = `http://127.0.0.1:${INSTALL_PORT}`
  return {
    start: sharedRelay(INSTALL_PORT, 'legan-install.sock'), env: { HTTPS_PROXY: at, HTTP_PROXY: at, https_proxy: at, http_proxy: at },
    close() { close(); for (const socket of sockets) socket.destroy() },
  }
}
