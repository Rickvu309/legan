import { cut } from '../../platform/index.ts'

export type App = { name: string | null; redirectUris: readonly string[] }

const MAX_NAME = 80
const MAX_ADDRESSES = 10
const MAX_ADDRESS = 2048
const ADDRESS = /^[a-z]+:\/\/[\w\-.~:[\]@!$&'()+,;=]+(?:[/?][\w\-.~:/?[\]@!$&'()+,;=%]*)?$/i
const OF_AN_EDITOR = new Set(['cursor:', 'vscode:'])
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

const isLoopback = ({ protocol, hostname }: URL): boolean => protocol === 'http:' && LOOPBACK.has(hostname)

function returnAddress(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > MAX_ADDRESS || !ADDRESS.test(value)) return null
  const url = URL.parse(value)
  if (!url?.hostname || url.username || url.password) return null
  return url.protocol === 'https:' || OF_AN_EDITOR.has(url.protocol) || isLoopback(url) ? url : null
}

function withoutPort(url: URL): string {
  const same = new URL(url)
  same.port = ''
  return same.href
}

export function returnsTo({ redirectUris }: App, used: string): boolean {
  if (redirectUris.includes(used)) return true
  const url = returnAddress(used)
  if (!url || !isLoopback(url)) return false
  return redirectUris.some(one => isLoopback(new URL(one)) && withoutPort(new URL(one)) === withoutPort(url))
}

export type CanBeSeen = (text: string) => boolean

function nameOf(value: unknown, canBeSeen: CanBeSeen): string | null {
  if (typeof value !== 'string') return null
  const shown = Array.from(value.replace(/\s/gu, ' ')).filter(one => one === ' ' || (canBeSeen(one) && !/\p{C}/u.test(one)))
  const plain = shown.join('').replace(/ +/g, ' ').trim()
  return cut(plain, MAX_NAME).trim() || null
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export function appOf(metadata: unknown, canBeSeen: CanBeSeen): App | 'invalid_client_metadata' | 'invalid_redirect_uri' {
  if (!isRecord(metadata)) return 'invalid_client_metadata'
  const { client_name: name, redirect_uris: addresses } = metadata
  if (!Array.isArray(addresses)) return 'invalid_redirect_uri'
  if (addresses.length > MAX_ADDRESSES) return 'invalid_client_metadata'
  const redirectUris = addresses.filter((one): one is string => returnAddress(one) !== null)
  return redirectUris.length ? { name: nameOf(name, canBeSeen), redirectUris } : 'invalid_redirect_uri'
}
