import { createHmac, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { countRequests } from '../../ops/release/budget.mjs'
import { ownsPid, readAccount, readState } from './runs.mjs'

export const SESSION_COOKIE = '__Host-legan_session'
export const FAMILY_COOKIE = '__Secure-legan_family'

export const familyTag = token => createHmac('sha256', token).update('legan family tag').digest('base64url')

export function cookiesOf(session) {
  const [token, ...rest] = session.split(';').map(part => part.trim())
  const named = rest.find(part => part.startsWith(`${FAMILY_COOKIE}=`))
  return { token, family: named ? named.slice(FAMILY_COOKIE.length + 1) : familyTag(token) }
}

export function cookieHeader(session) {
  const { token, family } = cookiesOf(session)
  return `${SESSION_COOKIE}=${token}; ${FAMILY_COOKIE}=${family}`
}

export function readSessionFile(file) {
  if (!file) throw new Error('name the session file with --cookie-file <file>')
  if (!existsSync(file)) throw new Error(`no session file at ${file}`)
  if (process.platform !== 'win32' && (statSync(file).mode & 0o077)) throw new Error(`${file} is readable by others; chmod 600 it first`)
  const line = readFileSync(file, 'utf8').split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#')) ?? ''
  const pair = line.replace(/^cookie:\s*/i, '').split(';').map(p => p.trim()).find(p => p.startsWith(`${SESSION_COOKIE}=`)) ?? line
  const token = pair.includes('=') ? pair.slice(pair.indexOf('=') + 1) : pair
  if (!token) throw new Error(`${file} holds no session`)
  return token
}

export function writeSessionFile(file, token) {
  writeFileSync(file, `${SESSION_COOKIE}=${token}\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
}

export function client(site, token = '', more = {}) {
  let session = token
  const json = async (method, path, body) => {
    const headers = { ...more, origin: site }
    if (session) headers.cookie = cookieHeader(session)
    const sent = body === undefined && method !== 'GET' ? {} : body
    if (sent !== undefined) headers['content-type'] = 'application/json'
    countRequests(site)
    const res = await fetch(`${site}/api${path}`, { method, headers, body: sent === undefined ? undefined : JSON.stringify(sent), redirect: 'manual', signal: AbortSignal.timeout(30_000) })
    for (const c of res.headers.getSetCookie?.() ?? []) {
      if (c.startsWith(`${SESSION_COOKIE}=`)) session = /Max-Age=0/i.test(c) ? '' : c.slice(SESSION_COOKIE.length + 1).split(';')[0]
    }
    const text = await res.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, data }
  }
  return { site, json, session: () => session }
}

export const alias = email => {
  const [name = '', domain = ''] = String(email ?? '').split('@')
  return name ? `${name.slice(0, 2)}…@${domain}` : 'unknown'
}

export async function whoami(api) {
  const { status, data } = await api.json('GET', '/auth/session')
  if (status !== 200) throw new Error(`${api.site} answered ${status} to the session check; the session is signed out or expired`)
  return { account: data.account.id, alias: alias(data.account.email), slug: data.workspace?.slug ?? null }
}

export function localRun(run) {
  const state = readState(run)
  if (!ownsPid(state.pid, run)) throw new Error(`run ${run} is not up; node ci/verify.mjs doctor ${run} says why`)
  return state
}

export async function signInLocal(state, { workspace, email, builder = false } = {}) {
  const address = email ?? `verify-${randomBytes(4).toString('hex')}@verify-legan.test`
  if (builder) {
    const listed = await fetch(`${state.control}/listed`, { method: 'POST', body: JSON.stringify({ email: address, list: 'builder' }), signal: AbortSignal.timeout(30_000) }).then(r => r.json())
    if (listed.error) throw new Error(listed.error)
  }
  const api = client(state.site)
  const started = await api.json('POST', '/auth/start', { email: address })
  if (started.status !== 204) throw new Error(`/auth/start answered ${started.status}`)
  const mail = await fetch(`${state.control}/mail/code`, { method: 'POST', body: JSON.stringify({ to: address }), signal: AbortSignal.timeout(30_000) }).then(r => r.json())
  if (!mail.code) throw new Error(mail.error ?? 'the run captured no sign-in code')
  const verified = await api.json('POST', '/auth/verify', { email: address, code: mail.code })
  if (verified.status !== 200) throw new Error(`/auth/verify answered ${verified.status}`)
  let slug = verified.data.workspace?.slug ?? null
  if (!slug) {
    const created = await api.json('POST', '/auth/workspace', { name: workspace ?? `Verify ${randomBytes(4).toString('hex')}` })
    if (![200, 201].includes(created.status)) throw new Error(`/auth/workspace answered ${[created.status, created.data?.error?.code].filter(Boolean).join(' ')}`)
    slug = created.data.workspace.slug
  }
  return { email: address, slug, token: api.session(), account: verified.data.account.id }
}

const onThisComputer = hostname => ['localhost', '127.0.0.1'].includes(hostname) || hostname.endsWith('.localhost')

export function pairingAddress(site) {
  const { hostname, port } = new URL(site)
  return hostname.endsWith('.localhost') ? `http://localhost:${port}` : site
}

export function target({ run, site, cookieFile }) {
  if (site) {
    if (run) throw new Error('name a run or --site, not both')
    let url
    try {
      url = new URL(site)
    } catch {
      throw new Error(`--site "${site}" is not a URL`)
    }
    if (url.protocol !== 'https:' && !onThisComputer(url.hostname)) throw new Error('--site must be https')
    return { run: null, state: null, site: url.origin, live: true, token: readSessionFile(cookieFile) }
  }
  if (!run) throw new Error('name a run, as stack up printed it, or --site <origin> --cookie-file <file>')
  const state = localRun(run)
  const token = cookieFile ? readSessionFile(cookieFile) : readAccount(run).session
  if (!token) throw new Error(`run ${run} has no signed-in account; node ci/verify.mjs session new ${run} --out <file> makes one`)
  return { run, state, site: state.site, live: false, token }
}
