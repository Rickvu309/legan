import { AGENT_IDS } from '../agent/agentList.ts'
import type { DeviceStorage } from './device.ts'
import { slugShaped } from '../address.ts'
import type { SyncedKey } from '../../../../shared/index.ts'
import { ORDER } from './keys.ts'

type Place = { id: string; slug: string; name: string; role: 'Owner' | 'Admin' | 'Member'; own?: true; oldSlugs?: string[] }
export type Places = { person: string; workspaces: Place[] }
const account = (id: unknown): id is string => typeof id === 'string' && /^acct_[a-zA-Z0-9_-]+$/.test(id)

export function placesOf(data: unknown): Places | null {
  const list = data as Partial<Places> | null
  if (!account(list?.person) || !Array.isArray(list.workspaces)) return null
  const workspaces: Place[] = []
  for (const entry of list.workspaces) {
    if (!account(entry?.id) || !slugShaped(entry.slug) || typeof entry.name !== 'string' || typeof entry.role !== 'string') return null
    if (entry.id === list.person ? entry.own !== true || !Array.isArray(entry.oldSlugs) || !entry.oldSlugs.every(slugShaped) : entry.own !== undefined || entry.oldSlugs !== undefined) return null
    if (['Owner', 'Admin', 'Member'].includes(entry.role)) workspaces.push(entry)
  }
  return { person: list.person, workspaces }
}

export const OWN_KEYS: readonly SyncedKey[] = [
  'settings', 'favorites', 'sidebar', 'recents', 'issuesList', 'inboxView', 'searchView', 'projectsView', 'initiativesView',
  'viewsView', 'workView', 'documentView', 'factoryViews', 'agentModel', 'agentStarred', 'homeDocumentViews', 'drafts', 'inbox',
]

export const staysHere = ({ collection, id }: { collection: string; id: string }, role: Place['role'] | undefined): boolean =>
  role !== 'Owner' && collection === ORDER && id !== 'inbox'

const lastKey = (person: string) => 'legan.workspace.last.' + person

export function lastPlace(storage: DeviceStorage | null, person: string) {
  try { return storage?.getItem(lastKey(person)) ?? null } catch { return null }
}

export function choosePlace({ person, workspaces }: Places, slug: string, storage: DeviceStorage | null) {
  const last = lastPlace(storage, person)
  const target = workspaces.find(entry => entry.slug === slug || entry.oldSlugs?.includes(slug))
  const place = target ?? workspaces.find(entry => entry.id === last) ?? workspaces.find(entry => entry.own) ?? workspaces[0]
  return { place, missed: !!slug && slug !== 'app' && !target }
}

export function rememberPlace(storage: DeviceStorage | null, person: string, workspace?: string) {
  if (workspace === undefined) {
    const last = lastPlace(storage, person)
    if (!last || last === person) return
    workspace = person
  }
  try { storage?.setItem(lastKey(person), workspace) } catch {}
}

export const deviceKey = (person: string, workspace?: string) => !workspace || workspace === person ? person : person + '~' + workspace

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
