import { existsSync } from 'node:fs'
import { BlockList, isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import { quiet } from './agents.mjs'

const STAND_IN = process.env.LEGAN_TAILSCALE || null
const APP = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'

const tailnet = new BlockList()
tailnet.addSubnet('100.64.0.0', 10, 'ipv4')
tailnet.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6')
const loopback = new BlockList()
loopback.addSubnet('127.0.0.0', 8, 'ipv4')

export const plainAddress = address => String(address ?? '').replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '').toLowerCase()

export function onTailnet(address) {
  const plain = plainAddress(address)
  const family = isIP(plain)
  return family !== 0 && tailnet.check(plain, family === 6 ? 'ipv6' : 'ipv4')
}

export function tailnetOf(server, standIn = STAND_IN) {
  const local = !!standIn && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(server).hostname)
  const allowed = address => onTailnet(address) || (local && loopback.check(plainAddress(address)))
  return { allowed, address: () => tailscaleAddress({ ...(standIn && { command: standIn }), allowed, ...(local && { held: () => true }) }) }
}

const heldHere = address => Object.values(networkInterfaces()).flat().some(own => plainAddress(own?.address) === address)

export async function tailscaleAddress({ command = process.platform === 'darwin' && existsSync(APP) ? APP : 'tailscale', held = heldHere, allowed = onTailnet } = {}) {
  const { failed, stdout } = await quiet(command, ['status', '--json', '--peers=false'])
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

export const withPort = (address, port) => `${isIP(address) === 6 ? `[${address}]` : address}:${port}`

export function splitAddress(value) {
  const [, six, four, port] = /^(?:\[([^\]]+)\]|([^:]+)):(\d{1,5})$/.exec(String(value ?? '')) ?? []
  const host = plainAddress(six ?? four)
  return isIP(host) && Number(port) > 0 && Number(port) < 65536 ? { host, port: Number(port) } : null
}
