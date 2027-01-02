import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import type { TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import { Secret, type AccountId, type Module } from '../../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../../platform/testing/index.ts'
import { bot } from '../../bot/index.ts'
import { decks } from '../../decks/index.ts'
import { documents } from '../../documents/index.ts'
import { factory } from '../../factory/index.ts'
import { files } from '../../files/index.ts'
import { grants, type Grant, type GrantsHandle } from '../../grants/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { membersFor } from '../../identity/testing/members.ts'
import { machines } from '../../machines/index.ts'
import { needs } from '../../needs/index.ts'
import { runs, type RunsHandle } from '../../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { createCalls } from '../call.ts'
import { door } from '../door.ts'
import { mcp } from '../index.ts'
import { createActionLog } from '../log.ts'
import type { AgentTool, Lane } from '../types.ts'

export const HOST = 'mcp.legan.test'
export const ADDRESS = `https://${HOST}/mcp`
const SITE = 'https://legan.test'
export const CALLBACK = 'http://127.0.0.1:8123/callback'
export const ALL = { level: 'full', projects: 'all', repositories: 'all' } as const

export type Choice = Pick<Grant, 'level' | 'projects' | 'repositories'>
export type Person = Awaited<ReturnType<typeof testSignIn>>
type Message = { jsonrpc?: string; id?: unknown; result?: Record<string, unknown>; error?: { code: number; message: string; data?: unknown } }

const JSON_TYPE = { 'content-type': 'application/json' }
const FORM = { 'content-type': 'application/x-www-form-urlencoded' }

export async function doorway(t: TestContext, tools?: readonly AgentTool[], { database, secret }: { database?: string; secret?: string } = {}) {
  const held: { grants?: GrantsHandle; records?: WorkspaceHandle; runs?: RunsHandle } = {}
  const stopping = new AbortController()
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      Object.assign(held, { grants: use(grants), records: use(workspace), runs: use(runs) })
      return {}
    },
  }
  const stoppable: Module = {
    ...mcp,
    start: (platform, use) => mcp.start({ ...platform, config: { ...platform.config, ...(secret && { edgeSecret: new Secret(secret) }) }, shutdown: AbortSignal.any([platform.shutdown, stopping.signal]) }, use),
  }
  const standIn: Module = {
    name: 'mcp',
    migrations: new URL('../migrations/', import.meta.url),
    start(platform, use) {
      const parts = { platform: { ...platform, shutdown: AbortSignal.any([platform.shutdown, stopping.signal]) }, identity: use(identity), grants: use(grants), records: use(workspace), runs: use(runs), factory: use(factory), log: createActionLog(platform) }
      return { direct: app => door(app, { ...parts, calls: createCalls(parts, tools ?? []) } as Parameters<Lane>[1]) }
    },
  }
  const usual = [identity, workspace, grants, files, machines, runs, decks, documents, factory]
  const jobs: { ms: number; job: () => unknown }[] = []
  const { app, platform } = await testApp([...usual, ...(tools ? [standIn] : [needs, bot, stoppable]), probe], { ...(database && { database }), mcp: { mode: 'on', host: HOST }, every: (ms, job) => void jobs.push({ ms, job }) })
  t.after(() => platform.close())
  const { grants: connected, records, runs: work } = held
  assert.ok(connected && records && work)

  let made = 0
  const person = async (name = `Studio ${++made}`, email?: string): Promise<Person> => {
    const signedIn = await testSignIn(app, platform, email)
    assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers: signedIn.headers, body: JSON.stringify({ name }) })).status, 201)
    return signedIn
  }
  const join = async (place: AccountId, who: AccountId) => {
    const members = membersFor(platform.db, place)
    await members.allowSeveral()
    await members.join(who, 'Member')
  }
  const put = async (place: AccountId, collection: string, id: string, data: Record<string, unknown>) => {
    const [result] = await records.mutate(place, 'browser', [{ mutationId: `put-${collection}-${id}`, collection, id, op: 'put', data }])
    assert.equal(result?.status, 'applied', collection)
  }
  const send = async (path: string, body: unknown, headers: Record<string, string>) => {
    const res = await app.request(`/api/grants/${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
    const said = (await res.json()) as Record<string, unknown>
    assert.equal(res.status, 200, JSON.stringify(said))
    return said
  }
  const allow = async (address: URL, who: Person, choice: Choice = ALL, place: AccountId = who.accountId) => {
    const { ask } = await send('ask', { query: address.search }, { origin: SITE, ...JSON_TYPE })
    const page = await send('open', { ask, workspace: place }, who.headers)
    const { to } = await send('answer', { ask, choice: { workspace: place, ...choice } }, who.headers)
    return { page, to: new URL(String(to)) }
  }
  const outside = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { host: HOST, ...(init.headers as Record<string, string>) } })
  const connect = async (who: Person, choice: Choice = ALL, place: AccountId = who.accountId) => {
    const registered = await outside('/oauth/register', { method: 'POST', headers: JSON_TYPE, body: JSON.stringify({ client_name: 'Agent', redirect_uris: [CALLBACK] }) })
    const { client_id: clientId } = (await registered.json()) as { client_id: string }
    const verifier = randomBytes(32).toString('base64url')
    const address = new URL('/oauth/authorize', SITE)
    address.search = String(new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: ADDRESS }))
    const { to } = await allow(address, who, choice, place)
    const signIn = (fields: Record<string, string>, headers: Record<string, string> = {}) => outside('/oauth/token', { method: 'POST', headers: { ...FORM, ...headers }, body: String(new URLSearchParams({ client_id: clientId, ...fields })) })
    const issued = await signIn({ grant_type: 'authorization_code', code: to.searchParams.get('code') ?? '', code_verifier: verifier, redirect_uri: CALLBACK })
    assert.equal(issued.status, 200)
    const { access_token: token, refresh_token: refresh } = (await issued.json()) as { access_token: string; refresh_token: string }
    const grant = await connected.check(token)
    assert.ok(grant)
    const renew = (headers?: Record<string, string>) => signIn({ grant_type: 'refresh_token', refresh_token: refresh }, headers)
    return { token, grant, renew, end: () => connected.disconnect({ workspace: place, person: who.accountId }, grant.id) }
  }

  const post = async (token: string | null, body: unknown, headers: Record<string, string> = {}) => outside('/mcp', {
    method: 'POST',
    headers: { ...JSON_TYPE, accept: 'application/json, text/event-stream', ...(token && { authorization: `Bearer ${token}` }), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return { app, platform, clock: platform.clock, grants: connected, records, runs: work, stopping, person, join, put, allow, outside, connect, post }
}

export function asked<T>(answer: Promise<T>): Promise<T> {
  answer.catch(() => {})
  return answer
}

export async function heard(res: Response): Promise<Message> {
  const text = await res.text()
  if (!res.headers.get('content-type')?.startsWith('text/event-stream')) return JSON.parse(text) as Message
  const data = text.split('\n').filter(line => line.startsWith('data: ')).at(-1)
  assert.ok(data, text)
  return JSON.parse(data.slice(6)) as Message
}

export const call = (name: string, given: Record<string, unknown> = {}, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: given } })

export const MODERN = { 'mcp-protocol-version': '2026-07-28' }
export const modern = (method: string, params: Record<string, unknown> = {}, id = 1) => ({
  body: { jsonrpc: '2.0', id, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } } },
  headers: { ...MODERN, 'mcp-method': method, ...(typeof params['name'] === 'string' && { 'mcp-name': params['name'] }) },
})

export async function overHttp(t: TestContext, app: { fetch: (request: Request) => Response | Promise<Response> }) {
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  t.after(() => {
    if ('closeAllConnections' in server) server.closeAllConnections()
    server.close()
  })
  const { port } = server.address() as AddressInfo
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const sent = new Request(input, init)
    const { host, pathname, search } = new URL(sent.url)
    const body = sent.body ? Buffer.from(await sent.arrayBuffer()) : null
    const out = request({ port, host: '127.0.0.1', method: sent.method, path: pathname + search, headers: { ...Object.fromEntries(sent.headers), host, ...(body && { 'content-length': body.length }) }, signal: sent.signal })
    out.end(body)
    const [res] = (await once(out, 'response')) as [import('node:http').IncomingMessage]
    const isEmpty = [202, 204, 304].includes(res.statusCode ?? 0) || sent.method === 'HEAD'
    if (isEmpty) res.resume()
    return new Response(isEmpty ? null : (Readable.toWeb(res) as WebReadableStream<Uint8Array> as ReadableStream<Uint8Array>), { status: res.statusCode ?? 0, headers: Object.entries(res.headers).map(([name, value]): [string, string] => [name, String(value)]) })
  }
}
