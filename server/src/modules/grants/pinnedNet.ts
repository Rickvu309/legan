import { Resolver } from 'node:dns/promises'
import type { IncomingMessage } from 'node:http'
import { request } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'

export type Net = {
  resolve(host: string, signal: AbortSignal): Promise<readonly string[]>
  request: typeof request
}

export type Refusal = 'private' | 'unreachable' | 'status' | 'size' | 'late'

type Limits = { accept: string; waitMs: number; maxBytes: number }

function listOf(family: 'ipv4' | 'ipv6', nets: readonly (readonly [net: string, prefix: number])[]): (address: string) => boolean {
  const list = new BlockList()
  for (const [net, prefix] of nets) list.addSubnet(net, prefix, family)
  return address => list.check(address, family)
}

const isReserved4 = listOf('ipv4', [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
const isGlobal6 = listOf('ipv6', [['2000::', 3]])
const isReserved6 = listOf('ipv6', [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
])

const isPublic = (address: string): boolean => (isIP(address) === 4 ? !isReserved4(address) : isGlobal6(address) && !isReserved6(address))

async function resolve(host: string, signal: AbortSignal): Promise<string[]> {
  const resolver = new Resolver({ timeout: 2000, tries: 2 })
  const cancel = () => resolver.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const found = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)])
    return found.flatMap(one => (one.status === 'fulfilled' ? one.value : []))
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

const INTERNET: Net = { resolve, request }

function answerOf(url: URL, address: string, accept: string, signal: AbortSignal, net: Net): Promise<IncomingMessage> {
  const at = { address, family: isIP(address) }
  const lookup: LookupFunction = (_host, { all }, found) => (all ? found(null, [at]) : found(null, at.address, at.family))
  const headers = { accept, 'accept-encoding': 'identity', 'user-agent': 'Legan/1' }
  return new Promise((answered, failed) => {
    const closed = () => failed(new Error('The server closed the connection without an answer.'))
    net.request(url, { agent: false, headers, lookup, signal, checkServerIdentity: () => undefined }, answered).on('error', failed).on('close', closed).end()
  })
}

async function read(url: URL, { accept, maxBytes }: Limits, net: Net, signal: AbortSignal): Promise<Buffer | Refusal> {
  try {
    const host = url.hostname.replace(/^\[(.*)\]$/, '$1')
    const found = isIP(host) ? [host] : await net.resolve(host, signal)
    const [address] = found
    if (!address) return 'unreachable'
    if (!found.every(isPublic)) return 'private'
    const answer = await answerOf(url, address, accept, signal, net)
    if (answer.statusCode !== 200) return 'status'
    const pieces: Buffer[] = []
    let size = 0
    for await (const piece of answer as AsyncIterable<Buffer>) {
      size += piece.length
      if (size > maxBytes) return 'size'
      pieces.push(piece)
    }
    return Buffer.concat(pieces)
  } catch {
    return 'unreachable'
  }
}

export async function fetchPinned(url: URL, limits: Limits, net: Net = INTERNET): Promise<Buffer | Refusal> {
  const over = new AbortController()
  const late = Promise.withResolvers<'late'>()
  const timer = setTimeout(() => {
    late.resolve('late')
    over.abort()
  }, limits.waitMs)
  try {
    return await read(url, limits, net, over.signal)
  } finally {
    clearTimeout(timer)
    over.abort()
  }
}
