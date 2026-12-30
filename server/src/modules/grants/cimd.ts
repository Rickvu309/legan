import type { Platform } from '../../platform/index.ts'
import { appOf, isRecord, type App, type CanBeSeen } from './metadata.ts'
import { fetchPinned, type Net, type Refusal } from './pinnedNet.ts'

const LIMITS = { accept: 'application/json', waitMs: 5000, maxBytes: 64 * 1024 }
const MAX_ADDRESS = 2048
const FRESH_MS = 5 * 60_000
const KEPT = 200
const AT_ONCE = 20

function documentAddress(id: string): URL | null {
  if (id.length > MAX_ADDRESS || /[?#]/.test(id)) return null
  const url = URL.parse(id)
  if (url?.href !== id || url.protocol !== 'https:' || url.pathname === '/') return null
  return url.username || url.password || url.port ? null : url
}

const allows = (listed: unknown, wanted: string): boolean => listed === undefined || (Array.isArray(listed) && listed.includes(wanted))

function parsed(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString())
  } catch {
    return null
  }
}

function appIn(bytes: Buffer, id: string, canBeSeen: CanBeSeen): App | null {
  const document = parsed(bytes)
  if (!isRecord(document) || document['client_id'] !== id || 'client_secret' in document || 'client_secret_expires_at' in document) return null
  const methods = document['token_endpoint_auth_methods_supported'] ?? [document['token_endpoint_auth_method'] ?? 'none']
  if (!allows(methods, 'none') || !allows(document['grant_types'], 'authorization_code') || !allows(document['response_types'], 'code')) return null
  const app = appOf(document, canBeSeen)
  return typeof app === 'string' || !app.name ? null : app
}

export type Documents = { read(id: string): Promise<App | 'busy' | null> }

export function createDocuments({ clock, log }: Pick<Platform, 'clock' | 'log'>, canBeSeen: CanBeSeen, net?: Net): Documents {
  const kept = new Map<string, { app: App; until: number }>()
  const asking = new Map<string, Promise<App | null>>()

  const refuse = ({ host }: URL, why: Refusal | 'document') => {
    log.info('grants.app_document_refused', { host, why })
    return null
  }

  async function ask(url: URL): Promise<App | null> {
    const id = url.href
    const bytes = await fetchPinned(url, LIMITS, net)
    if (typeof bytes === 'string') return refuse(url, bytes)
    const app = appIn(bytes, id, canBeSeen)
    if (!app) return refuse(url, 'document')
    const [oldest] = kept.keys()
    if (oldest && kept.size >= KEPT) kept.delete(oldest)
    kept.set(id, { app, until: clock.now().getTime() + FRESH_MS })
    return app
  }

  return {
    async read(id) {
      const held = kept.get(id)
      if (held && clock.now().getTime() < held.until) return held.app
      const url = documentAddress(id)
      if (!url) return null
      const same = asking.get(id)
      if (same) return same
      if (asking.size >= AT_ONCE) return 'busy'
      const asked = ask(url).finally(() => asking.delete(id))
      asking.set(id, asked)
      return asked
    },
  }
}
