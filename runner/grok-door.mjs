import { lookup } from 'node:dns/promises'
import { closeSync, openSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { request as secureRequest } from 'node:https'
import { BlockList, connect, createServer as createRelay, isIP } from 'node:net'
import { closeResponse } from './close-response.mjs'

export const HOSTS = ['cli-chat-proxy.grok.com']
export const UNREACHED = 'Grok Build couldn’t reach its service from this computer. Check that the computer is connected to the internet, then try again. If it is, wait a few minutes first.'
const RENEWAL = 'auth.x.ai'
const PORT = 443
const CONNECT_MS = 20000
const MOST_OPEN = 256
const PROXY_NAMES = ['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy']
const REFUSED = 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'
const FAILED = 'HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'
const OPEN = 'HTTP/1.1 200 Connection established\r\n\r\n'

const INSIDE = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) INSIDE.addSubnet(net, bits, 'ipv4')
const PUBLIC = new BlockList()
PUBLIC.addSubnet('2000::', 3, 'ipv6')
const NOT_PUBLIC = new BlockList()
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) NOT_PUBLIC.addSubnet(net, bits, 'ipv6')

export const onInternet = address => isIP(address) === 4 ? !INSIDE.check(address, 'ipv4') : isIP(address) === 6 && PUBLIC.check(address, 'ipv6') && !NOT_PUBLIC.check(address, 'ipv6')

const goesAround = (host, env) => (env.NO_PROXY || env.no_proxy || '').split(',').map(one => one.trim().toLowerCase().replace(/^\*?\./, '')).filter(Boolean).some(one => one === '*' || one === host || host.endsWith(`.${one}`))

export function proxyFor(host, env) {
  const set = PROXY_NAMES.map(name => env[name]?.trim()).find(Boolean)
  if (!set || goesAround(host, env)) return null
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(set) ? set : `http://${set}`)
  if (url && ['http:', 'https:'].includes(url.protocol) && url.hostname) return url
  throw Object.assign(new Error('This computer is set to reach the internet through a proxy of a kind that Legan can’t use for Grok Build. Set HTTPS_PROXY to an http or https proxy where the Legan runner starts, or choose another agent.'), { reason: 'sandbox_unavailable' })
}

const within = (stream, done, failed, ms = CONNECT_MS) => {
  const fail = error => { clearTimeout(timer); failed(error); stream.destroy() }
  const timer = setTimeout(() => fail(new Error('No answer in time.')), ms)
  stream.on('error', fail)
  return { ready: value => { clearTimeout(timer); done(value) }, fail }
}

const through = (proxy, target, ms) => new Promise((done, failed) => {
  const { protocol, hostname, port, username, password } = proxy
  const sign = username && { 'Proxy-Authorization': `Basic ${Buffer.from(`${decodeURIComponent(username)}:${decodeURIComponent(password)}`).toString('base64')}` }
  const asked = (protocol === 'https:' ? secureRequest : request)({ host: hostname.replace(/^\[|\]$/g, ''), port: port || (protocol === 'https:' ? 443 : 80), method: 'CONNECT', path: target, headers: { Host: target, ...sign }, agent: false })
  const { ready, fail } = within(asked, done, failed, ms)
  asked.once('connect', ({ statusCode }, socket, head) => {
    socket.on('error', () => socket.destroy())
    if (statusCode !== 200) {
      socket.destroy()
      return fail(new Error(`The proxy answered ${statusCode}.`))
    }
    if (head.length) socket.unshift(head)
    ready(socket)
  })
  asked.once('response', ({ statusCode }) => fail(new Error(`The proxy answered ${statusCode}.`)))
  asked.end()
})

async function direct(host, resolve, ms) {
  const found = await resolve(host)
  if (!found.length || !found.every(({ address }) => onInternet(address))) throw new Error('The name leads to an address that is not on the internet.')
  let last
  for (const { address } of found) {
    try {
      return await new Promise((done, failed) => {
        const socket = connect({ host: address, port: PORT })
        const { ready } = within(socket, done, failed, ms)
        socket.once('connect', () => ready(socket))
      })
    } catch (error) { last = error }
  }
  throw last
}

const listenAt = (server, at) => new Promise((done, failed) => {
  server.once('error', failed)
  server.listen(at, () => { server.off('error', failed); done(server.address()) })
})

const join = (one, other) => {
  for (const [from, to] of [[one, other], [other, one]]) {
    from.on('error', () => to.destroy())
    from.on('close', () => { if (!from.readableEnded) to.destroy() })
    from.pipe(to)
  }
}

export async function openGrokDoor({ folder, ports = [], tools, serves = true, env = process.env, onSignInEnded = () => {}, onAsked, resolve = host => lookup(host, { all: true }), connectMs, reach }) {
  const proxies = new Map((serves ? HOSTS : []).map(host => [host, proxyFor(host, env)]))
  const onward = reach ?? (host => proxies.get(host) ? through(proxies.get(host), `${host}:${PORT}`, connectMs) : direct(host, resolve, connectMs))
  const held = new Set()
  const servers = []
  let closed = false
  let ended = false
  let trouble = null
  const hold = socket => {
    if (closed) return socket.destroy()
    held.add(socket)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => held.delete(socket))
  }
  const door = createServer((_, response) => closeResponse(response, 403))
  door.maxConnections = MOST_OPEN
  door.on('connection', hold)
  door.on('clientError', (_, socket) => socket.destroy())
  door.on('upgrade', (_, socket) => socket.destroy())
  door.on('connect', async ({ url }, socket, head) => {
    const asked = url.replace(/:\d*$/, '')
    onAsked?.(asked)
    if (!proxies.has(asked) || url !== `${asked}:${PORT}`) {
      socket.end(REFUSED)
      if (closed || ended || asked !== RENEWAL) return
      ended = true
      return onSignInEnded()
    }
    let service
    try { service = await onward(asked) } catch {
      trouble = proxies.get(asked) ? 'Grok Build couldn’t reach its service through the proxy that this computer is set to use. Check that proxy, then try again.' : UNREACHED
      return socket.end(FAILED)
    }
    hold(service)
    if (closed || socket.destroyed) return service.destroy()
    trouble = null
    socket.write(OPEN)
    if (head.length) service.write(head)
    join(socket, service)
  })
  servers.push(door)
  const at = folder === undefined ? null : openSync(folder, 'r')
  const place = name => at === null ? { host: '127.0.0.1', port: 0 } : { path: `/proc/self/fd/${at}/${name}` }
  const close = () => {
    if (closed) return
    closed = true
    for (const server of servers) server.close()
    for (const socket of held) socket.destroy()
    if (at !== null) closeSync(at)
  }
  try {
    const { port = null } = await listenAt(door, place('door'))
    if (at !== null) for (const local of ports) {
      const relay = createRelay(socket => {
        hold(socket)
        const service = connect({ host: '127.0.0.1', port: local })
        hold(service)
        join(socket, service)
      })
      relay.maxConnections = MOST_OPEN
      servers.push(relay)
      await listenAt(relay, place(`port-${local}`))
    }
    let toolsPort = null
    if (tools) {
      tools.on('connection', hold)
      servers.push(tools)
      toolsPort = (await listenAt(tools, place('tools'))).port ?? null
    }
    return { port, toolsPort, trouble: () => trouble, close }
  } catch (error) {
    close()
    throw error
  }
}
