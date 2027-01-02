import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import type { TestContext } from 'node:test'
import { createApp, migrate, startModules, type Config, type Module, type ModuleHandle, type Platform } from '../../../platform/index.ts'
import { eraseAccount, inThisOrder, testPlatform, type TestPlatform } from '../../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle } from '../../identity/index.ts'
import { membersFor } from '../../identity/testing/members.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { seenOf, type Places } from '../choice.ts'
import { grants, type Grant, type GrantsHandle } from '../index.ts'
import { createStore, type Choice, type Reader, type Store } from '../store.ts'

export const ADDRESS = 'https://mcp.legan.test/mcp'
export const EVERYWHERE: Choice = { level: 'act', projects: 'all', repositories: 'all' }

const PLACES = { projects: [{ id: 'portal', name: 'Portal' }, { id: 'mobile', name: 'Mobile' }], repositories: ['portal', 'mobile'] }
export const MODULES: readonly Module[] = [identity, workspace, grants]
export const CALLBACK = 'http://127.0.0.1:8123/callback'

type Issued = { access: string; refresh: string; level: Grant['level'] }
type Allowed = { code: string; verifier: string; clientId: string; redirectUri: string }

export type Connections = {
  platform: TestPlatform
  clock: TestPlatform['clock']
  db: Platform['db']
  store: Store
  storeOn(through: Platform['db']): Store
  start(mcp?: Partial<Config['mcp']>): { handles: ModuleHandle[]; grants: GrantsHandle }
  grants: GrantsHandle
  person(name?: string): Promise<Reader>
  join(owner: Reader, guest: Reader): Promise<Reader>
  visit(by: Reader, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }>
  request(path: string, init: RequestInit): Promise<Response>
  page(by: Reader, method: string, path?: string, body?: unknown): Promise<{ status: number; body: any }>
  follow(by: Reader): Promise<{ until(text: string): Promise<string>; end(): Promise<void> }>
  put(place: Reader, collection: string, id: string, data: Record<string, unknown>): Promise<void>
  asked(reader: Reader, agent?: string): Promise<{ ask: string; verifier: string }>
  allow(reader: Reader, choice?: Choice, agent?: string): Promise<Allowed>
  connect(reader: Reader, choice?: Choice, agent?: string): Promise<Issued & { id: Grant['id'] }>
  change(reader: Reader, id: Grant['id'], was: Choice, choice: Choice, places?: Places): ReturnType<GrantsHandle['change']>
  hold(id: Grant['id']): Promise<Grant | null>
  write(id: Grant['id']): Promise<{ grant: Grant | null; end(): Promise<void> }>
  remove(by: Reader, member: Reader): Promise<number>
  leave(reader: Reader): Promise<unknown>
  erase(account: Reader['person'], through?: Platform['db']): Promise<unknown>
  queued(id: Grant['id'], jobs: ReadonlyArray<() => Promise<unknown>>): Promise<unknown[]>
  count(table: string): Promise<number | undefined>
}

export async function connections(t: TestContext, later: readonly Module[] = [], given?: TestPlatform): Promise<Connections> {
  const modules = [...MODULES, ...later]
  const platform = given ?? await testPlatform({ mcp: { mode: 'on', host: 'mcp.legan.test' } })
  const running: { release: () => void; done: Promise<unknown> }[] = []
  t.after(async () => {
    for (const { release } of running) release()
    await Promise.allSettled(running.map(({ done }) => done))
    await platform.close()
  })
  const { db } = platform
  await migrate(db, modules)
  const app = createApp(modules, platform)
  const start = (mcp?: Partial<Config['mcp']>) => {
    const handles = startModules(MODULES, mcp ? { ...platform, config: { ...platform.config, mcp: { ...platform.config.mcp, ...mcp } } } : platform)
    return { handles, grants: handles.at(-1) as GrantsHandle }
  }
  const own = start()
  const storeOn = (through: Platform['db']) => createStore({ ...platform, db: through }, own.handles[0] as IdentityHandle)
  const store = storeOn(db)

  const signedIn = new Map<Reader['person'], Record<string, string>>()
  const person = async (name = 'Studio'): Promise<Reader> => {
    const { accountId, headers } = await testSignIn(app, platform)
    signedIn.set(accountId, headers)
    assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name }) })).status, 201)
    return { workspace: accountId, person: accountId }
  }
  let hasSeveral = false
  const join = async ({ workspace: place }: Reader, { person: who }: Reader): Promise<Reader> => {
    const members = membersFor(db, place)
    if (!hasSeveral) await members.allowSeveral()
    hasSeveral = true
    await members.join(who, 'Member')
    return { workspace: place, person: who }
  }
  const asked = async (reader: Reader, agent = 'Stand-in') => {
    const verifier = randomBytes(32).toString('base64url')
    const ask = await store.ask({ clientId: 'app-one', agent, redirectUri: CALLBACK, resource: ADDRESS, level: 'act', state: null }, createHash('sha256').update(verifier).digest('base64url'))
    await store.openAsk(ask, reader)
    return { ask, verifier }
  }
  const allow = async (reader: Reader, choice: Choice = EVERYWHERE, agent?: string) => {
    const { ask, verifier } = await asked(reader, agent)
    const answer = await store.answerAsk(ask, reader, choice)
    assert.ok(answer && typeof answer === 'object' && answer.code)
    return { code: answer.code, verifier, clientId: 'app-one', redirectUri: CALLBACK }
  }
  const connect = async (reader: Reader, choice: Choice = EVERYWHERE, agent?: string) => {
    const issued = await store.exchange(await allow(reader, choice, agent), ADDRESS)
    assert.ok(issued)
    const grant = await store.byAccess(issued.access, ADDRESS)
    assert.ok(grant)
    return { ...issued, id: grant.id }
  }
  const visit: Connections['visit'] = async ({ workspace: named, person: who }, method, path, body) => {
    const res = await app.request(`/api${path}`, { method, headers: { ...signedIn.get(who), 'x-legan-workspace': named }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : null }
  }
  const request: Connections['request'] = async (path, init) => app.request(path, init)
  const follow: Connections['follow'] = async by => {
    const { seq } = (await visit(by, 'GET', '/sync/snapshot')).body
    const res = await app.request(`/api/sync/stream?after=${seq}`, { headers: { ...signedIn.get(by.person), 'x-legan-workspace': by.workspace } })
    assert.ok(res.body)
    const pages = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let told = ''
    return {
      async until(text) {
        while (!told.includes(text)) {
          const { value, done } = await pages.read()
          assert.ok(!done, `The page was told no ${text}: ${told}`)
          told += value
        }
        return told
      },
      end: () => pages.cancel(),
    }
  }
  const page: Connections['page'] = (by, method, path = '', body) => visit(by, method, `/grants${path}`, body)
  const put = async ({ workspace: to }: Reader, collection: string, id: string, data: Record<string, unknown>) => {
    const [result] = await (own.handles[1] as WorkspaceHandle).mutate(to, 'browser', [{ mutationId: `put-${collection}-${id}-${String(data["repository"] ?? "")}`, collection, id, op: 'put', data }])
    assert.equal(result?.status, 'applied', collection)
  }
  const change: Connections['change'] = (reader, id, was, choice, places = PLACES) =>
    own.grants.change(reader, id, choice, { seen: seenOf(was), places })
  const hold = (id: Grant['id']) => db.tx(tx => own.grants.hold(tx, id))
  const write = async (id: Grant['id']) => {
    const [held, release] = [Promise.withResolvers<Grant | null>(), Promise.withResolvers<void>()]
    const done = db.tx(async tx => {
      held.resolve(await own.grants.hold(tx, id))
      await release.promise
    })
    running.push({ release: release.resolve, done })
    return {
      grant: await Promise.race([held.promise, done.then(() => null)]),
      async end() {
        release.resolve()
        await done
      },
    }
  }
  const remove = async (by: Reader, { workspace: place, person: who }: Reader) => (await visit({ workspace: place, person: by.person }, 'DELETE', `/members/${who}`)).status
  const leave = (reader: Reader) => membersFor(db, reader.workspace).leave(reader.person)
  const erase = (account: Reader['person'], through: Platform['db'] = db) => eraseAccount({ ...platform, db: through }, own.handles, account, { settleMs: 0, stopMs: 0 })
  const queued = (id: Grant['id'], jobs: ReadonlyArray<() => Promise<unknown>>) =>
    inThisOrder(platform, tx => tx.query('select id from grants_grants where id = $1 for update', [id]), jobs)
  const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]?.n
  return { platform, clock: platform.clock, db, store, storeOn, start, grants: own.grants, person, join, visit, request, page, follow, put, asked, allow, connect, change, hold, write, remove, leave, erase, queued, count }
}
