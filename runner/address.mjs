import { lookup } from 'node:dns/promises'
import { request } from 'node:http'
import { connect, isIP } from 'node:net'
import { connect as secure } from 'node:tls'
import { loopback, nearby } from './source.mjs'
import { heldHere, onTailnet, plainAddress } from './tailscale.mjs'

const STEP_MS = 5000

const bare = url => url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
const portOf = url => Number(url.port) || (url.protocol === 'https:' ? 443 : 80)
const isNear = url => loopback(url.hostname) || nearby(url.hostname) || onTailnet(bare(url))

export function nearAddresses(home) {
  if (process.platform === 'win32') return []
  let known
  try { known = Object.entries(home.readSources()) } catch { return [] }
  return known.flatMap(([id, { address, rev = 1 }]) => {
    const url = URL.canParse(address) ? new URL(address) : null
    return url && isNear(url) ? [{ id, rev, url }] : []
  })
}

function deviceAt(host, devices) {
  if (isIP(host)) return devices.find(({ addresses }) => addresses.includes(plainAddress(host)))
  return devices.find(({ dns }) => dns && (dns === host || (!host.includes('.') && dns.split('.')[0] === host)))
}

function placeOf(url, devices, held) {
  const host = bare(url)
  if (loopback(url.hostname) || (isIP(host) && held(host))) return 'this'
  const found = devices && deviceAt(host, devices)
  if (found?.self) return 'this'
  if (found && !found.tagged && found.user === devices.find(({ self }) => self).user) return 'device'
  if (!host.endsWith('.ts.net') && !onTailnet(host)) return 'network'
  return devices ? 'none' : 'unknown'
}

function isOpen(url, funnel) {
  if (!funnel) return null
  const port = portOf(url)
  return funnel.behind.has(port) || (!loopback(url.hostname) && funnel.ports.has(port))
}

export async function placeAddresses(home, network, { held = heldHere } = {}) {
  const near = nearAddresses(home)
  if (!near.length) return []
  const devices = near.every(({ url }) => loopback(url.hostname)) ? null : await network.devices?.().catch(() => null) ?? null
  const placed = near.map(({ id, rev, url }) => ({ id, rev, url, on: placeOf(url, devices, held) }))
  const funnel = placed.some(({ on }) => on === 'this') ? await network.funnel?.().catch(() => null) ?? null : null
  return placed.map(({ id, rev, url, on }) => ({ id, rev, on, open: on === 'this' ? isOpen(url, funnel) : null }))
}

function within(socket, event, ms) {
  return new Promise((ok, no) => {
    socket.setTimeout(ms, () => socket.destroy(new Error('It took too long.')))
    socket.once(event, ok).once('error', no).once('close', () => no(new Error('It closed.')))
  })
}

function answered(socket, url, ms) {
  return new Promise(ok => {
    const timer = setTimeout(() => ok(false), ms)
    const end = value => { clearTimeout(timer); ok(value) }
    request({ createConnection: () => socket, method: 'GET', path: url.pathname, headers: { host: url.host, connection: 'close' } }, () => end(true)).once('error', () => end(false)).end()
  })
}

export async function checkAddress(address, { stepMs = STEP_MS, ca } = {}) {
  const url = new URL(address)
  const host = bare(url)
  const sockets = []
  const open = socket => {
    sockets.push(socket.on('error', () => {}))
    return socket
  }
  let timer
  const late = new Promise((_, no) => { timer = setTimeout(no, stepMs, new Error('It took too long.')) })
  late.catch(() => {})
  try {
    if (!isIP(host)) {
      try { await Promise.race([lookup(host), late]) } catch { return 'name' }
    }
    let socket = open(connect({ host, port: portOf(url) }))
    try { await within(socket, 'connect', stepMs) } catch { return 'connection' }
    if (url.protocol === 'https:') {
      socket = open(secure({ socket, ca, rejectUnauthorized: true, ...(isIP(host) ? { host } : { servername: host }) }))
      try { await within(socket, 'secureConnect', stepMs) } catch { return 'certificate' }
    }
    return await answered(socket, url, stepMs) ? 'answers' : 'silent'
  } finally {
    clearTimeout(timer)
    for (const socket of sockets) socket.destroy()
  }
}
