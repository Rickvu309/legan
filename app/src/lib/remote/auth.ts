import { invitations } from './invitations.ts'
import { safeNext } from '../address.ts'
import { choosePlace, lastPlace, placesOf, rememberPlace } from './workspaces.ts'
import { forgetChoicesAndWords, joinedKeys, notices, removeMissing, showNotices } from './removed.ts'

interface AuthRequest {
  method: string
  headers: Record<string, string>
  credentials: RequestCredentials
  cache: RequestCache
  body?: string
  signal?: AbortSignal
}

interface AuthResponse {
  status: number
  ok: boolean
  json(): Promise<unknown>
  headers: { get(name: string): string | null }
}

type AuthFetch = (url: string, init: AuthRequest) => Promise<AuthResponse>

type AuthAnswer =
  | { ok: true; status: number; data: unknown }
  | { ok: false; status: 0; code: 'network' }
  | { ok: false; status: number; code: string; retryAfter: number; message: string; suggestion: string | null }

interface RefusalBody {
  error?: { code?: string; message?: string; suggestion?: string | null }
}

const BEHIND = 'legan.may-be-left'
const SIGN_OUT_WITHIN_MS = 10_000

function behind() {
  try {
    sessionStorage.setItem(BEHIND, 'yes')
  } catch {}
}

function toldByAddress(): boolean {
  try {
    const { pathname, search, hash } = location
    const parts = search.slice(1).split('&')
    if (!parts.includes('left')) return false
    const rest = parts.filter(part => part !== 'left').join('&')
    history.replaceState(history.state, '', pathname + (rest && '?' + rest) + hash)
    return true
  } catch {
    return false
  }
}

function toldHere(): boolean {
  try {
    const said = sessionStorage.getItem(BEHIND) !== null
    sessionStorage.removeItem(BEHIND)
    return said
  } catch {
    return false
  }
}

const wasBehind = (): boolean => [toldByAddress(), toldHere()].includes(true)

interface AuthApiOptions {
  slug?: () => string
  fetch?: AuthFetch
  base?: string
  silentMs?: number
  pauseMs?: number
}

async function finishLogout(): Promise<void> {
  try {
    const kept = globalThis.localStorage
    if (!Array.from({ length: kept.length }, (_, i) => kept.key(i) ?? '').some(key => key.startsWith('legan.left.') && kept.getItem(key) !== 'done')) return
    await (await import('./device.ts')).sweepLeft(kept)
  } catch {}
}

const pageSecret = (): string => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

const isLost = (answer: AuthAnswer): boolean => answer.status === 0 || answer.status >= 500

function requestedSlug() {
  const here = globalThis.location
  if (!here) return ''
  const next = safeNext(new URLSearchParams(here.search).get('next'), here.origin)
  const first = (next ?? here.pathname).split(/[/?#]/)[1] ?? ''
  return ['app', 'login', 'signup', 'unsent', 'logout'].includes(first) ? '' : first
}

export function createAuthApi({ slug = requestedSlug, fetch: fetchImpl = (url, init) => globalThis.fetch(url, init), base = '/api', silentMs = 10_000, pauseMs = 1000 }: AuthApiOptions = {}) {
  let retry: { proof: string; secret: string } | undefined
  let latest = 0

  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<AuthAnswer> {
    const init: AuthRequest = { method, headers: { accept: 'application/json', ...headers }, credentials: 'same-origin', cache: 'no-store', ...(signal && { signal }) }
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    let response: AuthResponse
    try {
      response = await fetchImpl(base + path, init)
    } catch {
      return { ok: false, status: 0, code: 'network' }
    }
    const data = response.status === 204 ? null : await response.json().catch(() => null)
    if (response.ok) return { ok: true, status: response.status, data }
    const retryAfter = Number(response.headers.get('retry-after')) || 0
    const error = (data as RefusalBody | null)?.error
    return { ok: false, status: response.status, code: error?.code || 'unknown', retryAfter, message: error?.message || '', suggestion: error?.suggestion || null }
  }
  async function callWithData(...args: Parameters<typeof call>): Promise<AuthAnswer> {
    const answer = await call(...args)
    return answer.ok && !answer.data ? { ok: false, status: 0, code: 'network' } : answer
  }

  let selected: Record<string, string> = {}
  let asking: Promise<AuthAnswer> | null = null
  const sessionHeaders = { 'x-legan-page-session': 'open' }
  async function resolve(answer: AuthAnswer): Promise<AuthAnswer> {
    const required = !answer.ok && answer.status === 409 && answer.code === 'workspace_needed'
    if (!answer.ok && !required) return answer
    const data = (answer.ok ? answer.data : null) as { account?: { id?: string }; workspace?: { slug?: string }; onward?: string } | null
    const person = data?.account?.id
    if (!required && !person) return answer
    const target = slug()
    let storage: Storage | null = null
    try { storage = globalThis.localStorage ?? null } catch {}
    selected = {}
    const different = !!target && target !== data?.workspace?.slug
    const last = !target && person && lastPlace(storage, person)
    if (!required && person && data?.workspace && !different && (!last || last === person) && !(storage && joinedKeys(storage, person).length)) {
      rememberPlace(storage, person)
      showNotices(storage, person, false)
      return answer
    }
    const result = await call('GET', '/auth/workspaces', undefined, person ? { 'x-legan-account': person } : {})
    const places = result.ok && placesOf(result.data)
    if (!places) {
      if (!answer.ok || !person) return result.ok ? { ok: false, status: 0, code: 'network' } : result
      const missed = different && !!data?.workspace
      showNotices(storage, person, missed)
      return missed ? { ...answer, data: { ...data, missed } } : answer
    }
    if (person && person !== places.person) return { ok: false, status: 0, code: 'network' }
    const { place, missed } = choosePlace(places, target, storage)
    await removeMissing(storage, globalThis.indexedDB, places)
    if (!place) {
      showNotices(storage, places.person, missed)
      return { ok: true, status: 200, data: { ...data, account: data?.account ?? { id: places.person }, workspace: null } }
    }
    selected = { 'x-legan-account': places.person, 'x-legan-workspace': place.id }
    const named = await call('GET', '/auth/session', undefined, { ...sessionHeaders, ...selected })
    if (!named.ok) return named
    const opened = named.data as { account?: { id?: string }; workspace?: { slug?: string } } | null
    if (opened?.account?.id !== places.person || opened.workspace?.slug !== place.slug) return { ok: false, status: 0, code: 'network' }
    showNotices(storage, places.person, missed)
    rememberPlace(storage, places.person, place.id)
    return { ...named, data: { ...opened, ...(data?.onward && { onward: data.onward }), ...(missed && { missed: true }) } }
  }
  async function askSession() {
    const answer = await callWithData('GET', '/auth/session', undefined, sessionHeaders)
    try {
      const current = answer.ok ? (answer.data as { account?: { id?: string } } | null)?.account?.id : answer.status === 401 ? null : undefined
      if (Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).some(key => key?.startsWith('legan.exit.'))) await (await import('./leaveHere.ts')).recover(localStorage, current)
    } catch {}
    if (answer.status === 401) void finishLogout()
    return resolve(answer)
  }
  return {
    notices,
    invitations: (account: string) => invitations(async (method, path, options) => {
      const result = await call(method, path, options?.json, { 'x-legan-account': account })
      if (!result.ok) throw result
      return result.data
    }),
    async session() {
      const mine = askSession()
      asking = mine
      try {
        return await mine
      } finally {
        if (asking === mine) asking = null
      }
    },
    start: (email: string, goal: { app?: string; next?: string } = {}) => call('POST', '/auth/start', { email, ...goal }),
    openLink: (token: string) => callWithData('POST', '/auth/link', { token }),
    async verify(proof: { token: string } | { email: string; code: string }, mode?: 'once') {
      const attempt = ++latest
      const identity = JSON.stringify('token' in proof ? [proof.token] : [proof.email, proof.code])
      const secret = retry?.proof === identity ? retry.secret : pageSecret()
      retry = undefined
      const body = { ...proof, pageSecret: secret }
      const send = async (timeout: number) => {
        const silence = new AbortController()
        const timer = setTimeout(() => silence.abort(), timeout)
        try {
          return await callWithData('POST', '/auth/verify', body, sessionHeaders, silence.signal)
        } finally {
          clearTimeout(timer)
        }
      }
      const first = await send(silentMs)
      if (!isLost(first) || mode === 'once') {
        if (attempt === latest && isLost(first)) retry = { proof: identity, secret }
        return resolve(first)
      }
      await new Promise(resolve => setTimeout(resolve, pauseMs))
      const second = await send(2 * silentMs)
      if (attempt === latest && isLost(second)) retry = { proof: identity, secret }
      return resolve(second)
    },
    workspace: (details: { name: string; slug?: string }, account?: string) =>
      callWithData('POST', '/auth/workspace', details, account ? { 'x-legan-account': account } : {}),
    async factory() {
      const beside = asking && call('GET', '/factory')
      await asking?.catch(() => {})
      return beside && !selected['x-legan-workspace'] ? beside : call('GET', '/factory', undefined, selected)
    },
    signOut: async (account: string, signIn?: string) => {
      const result = await call('POST', '/auth/sign-out', {}, { 'x-legan-account': account, ...(signIn !== undefined && { 'x-legan-page-session': signIn }) }, AbortSignal.timeout(SIGN_OUT_WITHIN_MS))
      if (result.ok || result.status === 401) {
        try { forgetChoicesAndWords(localStorage, account) } catch {}
      }
      return result
    },
    behind,
    wasBehind,
    leaving: async (options: Parameters<typeof import('./leaveHub.ts').leaveHub>[0]) => (await import('./leaveHub.ts')).leaveHub({ ...options, workspace: selected['x-legan-workspace'] }),
  }
}

createAuthApi.invitations = invitations
