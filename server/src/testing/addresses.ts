import assert from 'node:assert/strict'
import { after } from 'node:test'
import type { Hono } from 'hono'
import { inspectRoutes } from 'hono/dev'
import { modules } from '../modules.ts'
import { bot, type BotHandle } from '../modules/bot/index.ts'
import { channels, type ChannelsHandle } from '../modules/channels/index.ts'
import { testSignIn } from '../modules/identity/index.ts'
import { machines, setPollHold, type MachinesHandle } from '../modules/machines/index.ts'
import { runs, type RunsHandle } from '../modules/runs/index.ts'
import { subagents, type SubagentsHandle } from '../modules/subagents/index.ts'
import { workspace, type WorkspaceHandle } from '../modules/workspace/index.ts'
import type { Env, Module } from '../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../platform/testing/index.ts'
import table from './addresses.json' with { type: 'json' }
import { AGENTS_HOST } from './standInAgents.ts'

export type Line = { route: string; who: string; answers: string; group: string }

export const LINES: readonly Line[] = Object.entries<string[]>(table).map(([route, [who = '', answers = '', group = '']]) => ({ route, who, answers, group }))

export const WALKS: Readonly<Record<string, string>> = {
  office: 'server/src/addressesOffice.test.ts',
  computers: 'server/src/addressesComputers.test.ts',
  factory: 'server/src/addressesFactory.test.ts',
  chat: 'server/src/addressesChat.test.ts',
}

function addressesOf(app: Hono<Env>): string[] {
  const routes = inspectRoutes(app).map(({ method, path, isMiddleware }) => ({ address: `${method} ${path}`, path, coversAll: method === 'ALL', isMiddleware }))
  const answering = routes.filter(({ isMiddleware }) => !isMiddleware)
  const found = new Set(answering.map(({ address }) => address))
  const served = new Set(answering.map(({ path }) => path))
  const unread = routes.flatMap(({ address, path, coversAll }) => (address.endsWith('*') || found.has(address) || (coversAll && served.has(path)) ? [] : [address]))
  assert.deepEqual(unread, [], 'The last function of each of these addresses takes a second parameter, so Hono counts it as middleware. Give it one parameter, the context.')
  return [...found].toSorted()
}

export const isDirect = (route: string): boolean => !route.includes(' /api/')

export function assertSameAddresses(app: Hono<Env>, direct?: Hono<Env>): void {
  const served = [...addressesOf(app), ...(direct ? addressesOf(direct) : [])]
  const written = LINES.map(({ route }) => route).filter(route => direct || !isDirect(route))
  const unlisted = served.filter(route => !written.includes(route))
  const gone = written.filter(route => !served.includes(route))
  const told = [
    ...(unlisted.length ? [
      'These addresses have no line in server/src/testing/addresses.json:',
      ...unlisted.map(route => `  ${route}`),
      'Add one line for each, with three fields: "METHOD /api/path": ["who may call it", "what it answers with", "group"]. An address at MCP_HOST has no /api',
      '  1. who may call it: everybody, signed-in, computer (a computer’s token), run (a run’s token), service (a signature) or agent (an outside agent’s token)',
      '  2. what it answers with, in a few plain words',
      `  3. group, only for signed-in: ${Object.entries(WALKS).map(([group, file]) => `${group} (${file})`).join(', ')}`,
      'A signed-in address also needs its request, way(…), in the test file of its group. That test shows that another account gets the same answer as for an id that does not exist.',
    ] : []),
    ...(gone.length ? ['These lines in server/src/testing/addresses.json have no address any more. Remove them, and their requests way(…) in the test file of their group:', ...gone.map(route => `  ${route}`)] : []),
  ]
  assert.ok(!told.length, told.join('\n'))
}

export type Ask = { path: string; body?: unknown; headers?: Record<string, string> }
export type Answer = { status: number; text: string; named: string | null; headers: Readonly<Record<string, string>> }
export type At = (name: string) => string
export type Way = { route: string; ask: (at: At, own: At) => Ask }
type Records = { records: Array<{ collection: string; id: string; rev: number; data: Record<string, unknown> | null }> }

const START = new Date('2026-12-16T10:00:00.000Z')
const ULID = /\b[a-z]+_[0-9A-HJKMNP-TV-Z]{26}\b/g

export const way = (route: string, ask: Way['ask']): Way => ({ route, ask })

export async function twoAccounts(options: TestPlatformOptions = {}, served: readonly Module[] = modules) {
  const opened: { runs?: RunsHandle; computers?: MachinesHandle; bot?: BotHandle; channels?: ChannelsHandle; records?: WorkspaceHandle; subagents?: SubagentsHandle; direct?: Hono<Env> } = {}
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      Object.assign(opened, { runs: use(runs), computers: use(machines), bot: use(bot), channels: use(channels), records: use(workspace), subagents: use(subagents) })
      return { direct: app => void (opened.direct = app) }
    },
  }
  const { app, platform } = await testApp([...served, probe], {
    start: START, router: true, hub: { mode: 'on' }, ownSourcesFor: { mode: 'on' }, bot: { thread: 'on' }, mcp: { mode: 'on', host: AGENTS_HOST }, ...options,
  })
  after(() => platform.close())
  setPollHold(platform, 0)
  const { runs: work, computers, bot: talk, channels: mail, records, subagents: parts, direct } = opened
  assert.ok(work && computers && talk && mail && records && parts && (direct || options.mcp?.mode === 'off'))

  let asked = 0
  const fresh = () => `ask-${++asked}`

  const send = async (method: string, { path, body, headers = {} }: Ask): Promise<Answer> => {
    const isWhole = body instanceof FormData || typeof body === 'string'
    const kept = body instanceof FormData ? Object.fromEntries(Object.entries(headers).filter(([name]) => name !== 'content-type')) : headers
    const res = await app.request(`/api${path}`, { method, headers: kept, ...(body !== undefined && { body: isWhole ? body : JSON.stringify(body) }) })
    return { status: res.status, text: await res.text(), named: res.headers.get('content-disposition'), headers: Object.fromEntries([...res.headers].filter(([name]) => name !== 'x-request-id')) }
  }

  const person = async (name: string) => {
    const { accountId, headers } = await testSignIn(app, platform, `${name}@kestrel.example`)
    platform.mayBuild(accountId, true)
    const ids: Record<string, string> = {}
    const heard: Answer[] = []
    const ask = async (method: string, { headers: more, ...rest }: Ask): Promise<Answer> => {
      const answer = await send(method, { ...rest, headers: { ...headers, ...more } })
      heard.push(answer)
      return answer
    }
    const ok = async <T>(method: string, path: string, body?: unknown, more: Record<string, string> = {}): Promise<T> => {
      const { status, text } = await ask(method, { path, body, headers: more })
      assert.ok(status < 300, `${method} ${path} answered ${status}: ${text}`)
      return (text ? JSON.parse(text) : null) as T
    }
    const all = async (collection: string) => (await ok<Records>('GET', '/sync/snapshot')).records.flatMap(({ collection: of, id, rev, data }) => (of === collection && data ? [{ id, rev, data }] : []))
    const changes = async (collection: string, id: string, change: Record<string, unknown>) => {
      const { results } = await ok<{ results: Array<{ status: string }> }>('POST', '/sync/mutations', { mutations: [{ mutationId: fresh(), collection, id, ...change }] })
      assert.deepEqual(results.map(({ status }) => status), ['applied'], `${collection} ${id}`)
    }
    const put = (collection: string, id: string, data: Record<string, unknown>) => changes(collection, id, { op: 'put', data })
    const patch = async (collection: string, id: string, data: Record<string, unknown>) => {
      const stored = (await all(collection)).find(one => one.id === id)
      assert.ok(stored, `${name} finds no ${collection} ${id}`)
      await changes(collection, id, { op: 'patch', data, baseRev: stored.rev })
    }
    const at: At = one => {
      const id = ids[one]
      assert.ok(id, `${name} has no ${one}`)
      return id
    }
    return { name, accountId, headers, ids, heard, ask, ok, all, put, patch, at }
  }

  return { app, direct: direct ?? app, platform, runs: work, computers, bot: talk, channels: mail, records, subagents: parts, fresh, send, person, first: await person('first'), second: await person('second') }
}

export type Two = Awaited<ReturnType<typeof twoAccounts>>
export type Person = Two['first']

function elsewhere(ids: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(ids).map(([name, id], n) => {
    const moved = id.replace(/_[0-9A-HJKMNP-TV-Z]{26}(?![0-9A-Z])/g, `_${String(n).padStart(26, '0')}`)
    return [name, moved === id ? id.replace(/[a-z0-9]+$/i, last => (/^\d+$/.test(last) ? '9' : 'z').repeat(last.length)) : moved]
  }))
}

export async function asForNobody(who: Person, id: string, ask: (id: string) => Ask, method = 'GET'): Promise<{ theirs: Answer; none: Answer }> {
  const nowhere = elsewhere({ id })['id'] ?? ''
  assert.notEqual(nowhere, id)
  const hear = async (one: string): Promise<Answer> => {
    const answer = await who.ask(method, ask(one))
    return { ...answer, text: settled(answer.text.replaceAll(one, '<asked>')) }
  }
  return { theirs: await hear(id), none: await hear(nowhere) }
}

const wordsOf = ({ status, text, named }: Answer) => `${status} ${named ?? ''} ${text}`

function without(said: string, names: ReadonlySet<string>, ids: Readonly<Record<string, string>>): string {
  const longest = [...names].map(name => [name, ids[name] ?? ''] as const).toSorted(([, a], [, b]) => b.length - a.length)
  return longest.reduce((text, [, id]) => text.replaceAll(id, '<asked>').replaceAll(encodeURIComponent(id), '<asked>'), said)
}

export const settled = (said: string) => said.replace(/\bask-\d+\b/g, '<ask>').replace(ULID, '<new>').replace(/task\+v-[a-z2-7]+/g, '<new>').replace(/\b[A-Z]{2,4}-\d+\b/g, '<key>').replace(/"(seq|rev)":\d+/g, '"$1":0').replace(/This is next|\d+ jobs? (is|are) ahead/g, '<place>')

const methodOf = (route: string) => route.split(' ')[0] ?? ''

const fits = (route: string, path: string) => new RegExp(`^${route.split(' ')[1]?.replace(/:\w+/g, '[^/]+')}$`).test(`/api${path.split('?')[0]}`)

export type Secrets = { ids: ReadonlySet<string>; words: readonly string[] }

export function secretsOf({ ids, heard, accountId }: Person, words: readonly string[]): Secrets {
  const met = heard.flatMap(answer => wordsOf(answer).match(ULID) ?? [])
  return { ids: new Set([accountId, ...met, ...Object.values(ids).filter(Boolean)]), words }
}

export function holdsNone(said: string, { ids, words }: Secrets, where: string): void {
  assert.deepEqual([...ids, ...words].filter(one => said.includes(one)), [], where)
}

const REFUSES_THE_FORM = /"code":"(invalid_request|invalid_json)"/

export async function eachForItsOwn({ first, second, platform }: Two, group: string, ways: readonly Way[], { words, heard = [] }: { words: readonly string[]; heard?: readonly string[] }): Promise<void> {
  const expected = LINES.filter(line => line.who === 'signed-in' && line.group === group).map(({ route }) => route)
  const asked = new Set([...ways.map(({ route }) => route), ...heard])
  assert.deepEqual(expected.filter(route => !asked.has(route)), [], `Add a request, way(…), for each of these signed-in addresses to ${WALKS[group]}. It uses an id of the first account, at(…), wherever the address takes an id.`)
  assert.deepEqual([...asked].filter(route => !expected.includes(route)), [], `These requests in ${WALKS[group]} have no signed-in line with the group ${group} in server/src/testing/addresses.json.`)

  const askedBy = async (who: Person, { route, ask }: Way, theirs: Readonly<Record<string, string>>) => {
    const names = new Set<string>()
    const request = ask(name => {
      first.at(name)
      names.add(name)
      return theirs[name] ?? ''
    }, who.at)
    assert.ok(fits(route, request.path), `${request.path} is not ${route}`)
    const answer = await who.ask(methodOf(route), request)
    return { names, answer, said: without(wordsOf(answer), names, theirs) }
  }
  const readByFirst = async () => {
    const answers: string[] = []
    for (const one of ways) {
      if (!one.route.startsWith('GET ')) continue
      const { answer, said } = await askedBy(first, one, first.ids)
      assert.ok(answer.status < 300, `${one.route} answers its own account with ${said}`)
      answers.push(`${one.route} ${said}`)
    }
    const { text } = await first.ask('GET', { path: '/sync/snapshot' })
    return [...answers, text]
  }

  await platform.outbox.drain()
  const before = await readByFirst()
  const secrets = secretsOf(first, words)
  for (const answer of second.heard) holdsNone(wordsOf(answer), secrets, `${second.name} before the walk`)

  const nowhere = elsewhere(first.ids)
  for (const [n, one] of ways.entries()) {
    const label = `${one.route} (${n})`
    const theirs = await askedBy(second, one, first.ids)
    holdsNone(theirs.said, secrets, label)
    if (!theirs.names.size) {
      assert.ok(theirs.answer.status < 300, `${label} answered ${theirs.said}`)
      continue
    }
    const none = await askedBy(second, one, nowhere)
    assert.doesNotMatch(none.said, REFUSES_THE_FORM, label)
    assert.equal(settled(theirs.said), settled(none.said), label)
  }

  await platform.outbox.drain()
  assert.deepEqual(await readByFirst(), before)

  for (const word of words) assert.ok(first.heard.some(answer => wordsOf(answer).includes(word)), `${word} was never heard`)
}

export async function listening({ app }: Two, who: Person, path: string, act: () => Promise<unknown>, until: string, mayEnd = false): Promise<string> {
  const stop = new AbortController()
  const res = await app.request(`/api${path}`, { headers: who.headers, signal: stop.signal })
  assert.equal(res.status, 200)
  const reader = res.body?.getReader()
  assert.ok(reader)
  const decoder = new TextDecoder()
  let said = ''
  const late = setTimeout(() => stop.abort(), 10_000)
  try {
    const read = async () => {
      const { done, value } = await reader.read()
      assert.ok(!done || mayEnd, `${path} ended before ${until}: ${said}`)
      if (value) said += decoder.decode(value, { stream: true })
      return !done
    }
    await read()
    await act()
    while (!said.includes(until) && (await read()));
    return said
  } finally {
    clearTimeout(late)
    stop.abort()
    await reader.cancel().catch(() => {})
  }
}
