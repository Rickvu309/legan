import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { BlockList, isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import { resolveCommand } from './launch.mjs'

const STAND_IN = process.env.LEGAN_TAILSCALE || null
export const TAILSCALE_APP = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'

const EVERYWHERE = new Set(['0.0.0.0/0', '::/0'])
const ASK_MS = 5000
const ADDRESS_MS = 10_000
const PING_MS = 4000

const tailnet = new BlockList()
tailnet.addSubnet('100.64.0.0', 10, 'ipv4')
tailnet.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6')
const loopback = new BlockList()
loopback.addSubnet('127.0.0.0', 8, 'ipv4')

const LONGEST = 64

export function plainAddress(address) {
  const said = String(address ?? '')
  return said.length > LONGEST ? '' : said.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '').toLowerCase()
}

export function onTailnet(address) {
  const plain = plainAddress(address)
  const family = isIP(plain)
  return family !== 0 && tailnet.check(plain, family === 6 ? 'ipv6' : 'ipv4')
}

export function tailnetOf(server, standIn = STAND_IN) {
  const local = !!standIn && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(server).hostname)
  const allowed = address => onTailnet(address) || (local && loopback.check(plainAddress(address)))
  const held = local ? () => true : heldHere
  const command = standIn ? { command: standIn } : {}
  return { allowed, held, address: () => tailscaleAddress({ ...command, allowed, held }), whois: address => whois(address, command), devices: () => devices(command), funnel: () => funnel(command), state: () => tailscaleState(command), program: () => command.command ?? installed(), ping: address => ping(address, command) }
}

const installed = () => (process.platform === 'darwin' && existsSync(TAILSCALE_APP) ? TAILSCALE_APP : 'tailscale')

export const heldHere = address => Object.values(networkInterfaces()).flat().some(own => plainAddress(own?.address) === address)

const asCommand = env => (process.platform === 'darwin' ? { ...env, TAILSCALE_BE_CLI: '1' } : env)

export function startTailscale(command, args, env = {}) {
  const resolved = resolveCommand(command)
  return resolved && spawn(resolved.file, [...resolved.prefix, ...args], { env: asCommand({ ...process.env, ...env }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
}

export function askTailscale(command, args, patienceMs = ASK_MS) {
  return new Promise(ok => {
    const resolved = resolveCommand(command)
    if (!resolved) return ok({ failed: true, missing: true, stdout: '', stderr: '' })
    const child = execFile(resolved.file, [...resolved.prefix, ...args], { env: asCommand(process.env), timeout: patienceMs, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => ok({ failed: !!error, missing: error?.code === 'ENOENT', stdout: String(stdout), stderr: String(stderr) }))
    child.stdin?.end()
  })
}

export async function tailscaleAddress({ command = installed(), held = heldHere, allowed = onTailnet } = {}) {
  const { failed, stdout } = await askTailscale(command, ['status', '--json', '--peers=false'], ADDRESS_MS)
  if (failed) return null
  let status
  try {
    status = JSON.parse(stdout)
  } catch {
    return null
  }
  if (status?.BackendState !== 'Running' || !Array.isArray(status.Self?.TailscaleIPs)) return null
  const own = status.Self.TailscaleIPs.map(plainAddress).filter(address => allowed(address) && held(address))
  return own.find(address => isIP(address) === 4) ?? own[0] ?? null
}

const NOT_RUNNING = /failed to connect|not running|to be running|isn.t running|is stopped/i
const STATES = { Running: 'running', Stopped: 'stopped', NoState: 'stopped', Starting: 'stopped', NeedsLogin: 'signed_out', NeedsMachineAuth: 'needs_approval' }
const nothing = tailscale => ({ tailscale, keyExpiresAt: null, blocksIncoming: null, network: null })

export async function tailscaleState({ command = installed(), patienceMs = ASK_MS } = {}) {
  const { failed, missing, stdout, stderr } = await askTailscale(command, ['status', '--json', '--peers=false'], patienceMs)
  if (missing) return nothing('missing')
  if (failed) return nothing(NOT_RUNNING.test(stderr) ? 'stopped' : 'unreadable')
  let status
  try {
    status = JSON.parse(stdout)
  } catch {
    return nothing('unreadable')
  }
  const tailscale = STATES[status?.BackendState] ?? 'unreadable'
  const expires = Date.parse(status?.Self?.KeyExpiry ?? '')
  const shields = tailscale === 'running' ? (await askTailscale(command, ['get', 'shields-up'], patienceMs)).stdout.trim() : ''
  const network = status?.CurrentTailnet?.StableID
  return {
    tailscale,
    keyExpiresAt: expires > 0 ? new Date(expires).toISOString() : null,
    blocksIncoming: { true: true, false: false }[shields] ?? null,
    network: typeof network === 'string' && network ? network : null,
  }
}

export async function ping(address, { command = installed(), patienceMs = PING_MS } = {}) {
  const plain = plainAddress(address)
  if (!isIP(plain)) return false
  const { stdout } = await askTailscale(command, ['ping', '--c=1', '--until-direct=false', '--timeout=3s', plain], patienceMs)
  return /^pong from /m.test(stdout)
}

const bare = network => plainAddress(network).replace(/^([\d.]+)\/32$|^([\da-f:]+)\/128$/, '$1$2')
const list = value => (Array.isArray(value) ? value : []).map(bare)
const parse = text => JSON.parse(text, (_, value, { source }) => (typeof value === 'number' && !Number.isSafeInteger(value) ? source : value))

async function ask(command, args) {
  const { failed, stdout, stderr } = await askTailscale(command, args)
  if (failed) throw new Error('Tailscale did not answer.', { cause: stderr.trim() })
  try {
    return parse(stdout)
  } catch {
    throw new Error('Tailscale gave an answer that can’t be read.')
  }
}

export async function whois(address, { command = installed() } = {}) {
  const plain = plainAddress(address)
  if (!isIP(plain)) return null
  const answer = await ask(command, ['whois', '--json', plain]).catch(error => {
    if (/^(peer not found|no match for ip)/im.test(error.cause ?? '')) return null
    throw error
  })
  if (!answer) return null
  const { Node: node } = answer
  if (!node?.StableID || !node.User || !Array.isArray(node.Addresses)) throw new Error('Tailscale gave an answer that can’t be read.')
  const addresses = list(node.Addresses)
  const routes = [...new Set([...list(node.AllowedIPs), ...list(node.PrimaryRoutes)])].filter(route => !addresses.includes(route) && !EVERYWHERE.has(route))
  const name = String(node.ComputedName || node.Name || '').split('.')[0]
  return { ...(name && { name }), id: String(node.StableID), user: String(node.User), tagged: list(node.Tags).length > 0, routes, addresses }
}

export async function devices({ command = installed() } = {}) {
  const status = await ask(command, ['status', '--json'])
  if (status?.BackendState !== 'Running' || !status.Self) throw new Error('Tailscale isn’t running or signed in on this computer.')
  return [status.Self, ...Object.values(status.Peer ?? {})].map(device => ({
    id: String(device.ID),
    user: String(device.UserID),
    name: String(device.DNSName ?? '').split('.')[0] || String(device.HostName ?? ''),
    dns: String(device.DNSName ?? '').replace(/\.$/, '').toLowerCase(),
    addresses: list(device.TailscaleIPs),
    tagged: list(device.Tags).length > 0,
    self: device === status.Self,
  }))
}

const portAt = place => Number(/:(\d+)(?:\/|$)/.exec(place)?.[1]) || (place.startsWith('http:') ? 80 : 443)

export async function funnel({ command = installed() } = {}) {
  const status = await ask(command, ['funnel', 'status', '--json'])
  const ports = new Set()
  const behind = new Set()
  for (const { AllowFunnel = {}, Web = {}, TCP = {} } of [status ?? {}, ...Object.values(status?.Foreground ?? {})]) {
    for (const place of Object.keys(AllowFunnel ?? {}).filter(key => AllowFunnel[key] === true)) {
      const port = portAt(place)
      ports.add(port)
      const targets = [...Object.values(Web?.[place]?.Handlers ?? {}).map(handler => handler?.Proxy), TCP?.[port]?.TCPForward]
      for (const target of targets) if (target) behind.add(portAt(String(target)))
    }
  }
  return { ports, behind }
}

export const withPort = (address, port) => `${isIP(address) === 6 ? `[${address}]` : address}:${port}`

export function splitAddress(value) {
  const [, six, four, port] = /^(?:\[([\da-f:]+)\]|([\d.]+)):(\d{1,5})$/i.exec(String(value ?? '')) ?? []
  const sound = isIP(six ?? four) === (six ? 6 : 4) && Number(port) > 0 && Number(port) < 65536
  return sound ? { host: plainAddress(six ?? four), port: Number(port) } : null
}
