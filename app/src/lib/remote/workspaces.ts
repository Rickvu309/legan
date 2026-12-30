import { AGENT_IDS } from '../agent/computer.ts'
import type { SyncedKey } from '../../../../shared/index.ts'
import { ORDER } from './keys.ts'
import type { Place } from './places.ts'
export { choosePlace, deviceKey, lastPlace, placesOf, rememberPlace, type Places } from './places.ts'

export const OWN_KEYS: readonly SyncedKey[] = [
  'settings', 'favorites', 'sidebar', 'recents', 'issuesList', 'inboxView', 'searchView', 'projectsView', 'initiativesView',
  'viewsView', 'workView', 'documentView', 'factoryViews', 'agentModel', 'agentStarred', 'homeDocumentViews', 'drafts', 'inbox',
]

export const staysHere = ({ collection, id }: { collection: string; id: string }, role: Place['role'] | undefined): boolean =>
  role !== 'Owner' && collection === ORDER && id !== 'inbox'

export type Page = { person: string; workspace?: string; recheck?: () => void; reload?: () => void }
export const knownAgents = AGENT_IDS.join()
const PAGE_AGENTS = 'x-legan-agents'

export const withAgents = <R extends { ok: boolean }>(send: (url: string, init: RequestInit) => Promise<R>, exiting?: () => (() => void) | null) => (url: string, init: RequestInit = {}): Promise<R> => {
  const headers = new Headers(init.headers)
  headers.set(PAGE_AGENTS, knownAgents)
  if (headers.has('if-none-match')) headers.set('x-legan-copy-agents', knownAgents)
  const pending = exiting?.()
  const reply = send(url, { ...init, headers })
  if (pending) void reply.then(res => { if (res.ok && exiting?.() === pending) pending() }, () => {})
  return reply
}

const ACCOUNT = 'x-legan-account'
const WORKSPACE = 'x-legan-workspace'
const personal = (url: string, method: string | undefined) => url.includes('/auth/') && !url.endsWith('/auth/session') && !(method === 'PATCH' && url.endsWith('/auth/workspace'))

type Answer = { status: number; json(): Promise<unknown>; clone?(): Answer }

export function naming<R extends Answer>(page: Page, send: (url: string, init: RequestInit) => Promise<R>) {
  return (url: string, init: RequestInit = {}): Promise<R> => {
    const headers = new Headers(init.headers)
    headers.set(ACCOUNT, page.person)
    if (page.workspace && !personal(url, init.method)) headers.set(WORKSPACE, page.workspace)
    const reply = send(url, { ...init, headers })
    if (!personal(url, init.method)) void reply.then(async res => {
      if (res.status === 404) page.recheck?.()
      if (res.status !== 409) return
      const body = await (res.clone?.() ?? res).json() as { error?: { code?: string } } | null
      if (body?.error?.code === 'workspace_needed') page.reload?.()
    }).catch(() => {})
    return reply
  }
}

export function namedLink(page: Page, url: string, stream = false) {
  if (!page.workspace && !stream) return url
  const params = new URLSearchParams({ ...(stream && { agents: knownAgents }), account: page.person })
  if (page.workspace) params.set('workspace', page.workspace)
  return url + (url.includes('?') ? '&' : '?') + params
}

export function namingUpload(page: Page, Request: typeof XMLHttpRequest | undefined) {
  return Request && class extends Request {
    override open(...args: [method: string, url: string | URL]) {
      super.open(...args)
      this.addEventListener?.('load', () => {
        if (this.status === 404) page.recheck?.()
        if (this.status !== 409) return
        try {
          const body = typeof this.response === 'string' ? JSON.parse(this.response) : this.response
          if (body?.error?.code === 'workspace_needed') page.reload?.()
        } catch {}
      })
      this.setRequestHeader(PAGE_AGENTS, knownAgents)
      this.setRequestHeader(ACCOUNT, page.person)
      if (page.workspace) this.setRequestHeader(WORKSPACE, page.workspace)
    }
  }
}
