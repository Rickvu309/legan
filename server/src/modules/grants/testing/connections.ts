import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import type { TestContext } from 'node:test'
import { createApp, migrate, startModules, type Config, type Module, type ModuleHandle, type Platform } from '../../../platform/index.ts'
import { eraseAccount, inThisOrder, testPlatform, type TestPlatform } from '../../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle } from '../../identity/index.ts'
import { membersFor } from '../../identity/testing/members.ts'
import { workspace } from '../../workspace/index.ts'
import { grants, type Grant, type GrantsHandle } from '../index.ts'
import { createStore, type Choice, type Reader, type Store } from '../store.ts'

export const ADDRESS = 'https://mcp.legan.test/mcp'
export const EVERYWHERE: Choice = { level: 'act', projects: 'all', repositories: 'all' }

export const MODULES: readonly Module[] = [identity, workspace, grants]
const CALLBACK = 'http://127.0.0.1:8123/callback'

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
  asked(reader: Reader): Promise<{ ask: string; verifier: string }>
  allow(reader: Reader, choice?: Choice): Promise<Allowed>
  connect(reader: Reader, choice?: Choice): Promise<Issued & { id: Grant['id'] }>
  hold(id: Grant['id']): Promise<Grant | null>
  write(id: Grant['id']): Promise<{ grant: Grant | null; end(): Promise<void> }>
  page(by: Reader, method: string, path: string, body?: object): Promise<number>
  remove(by: Reader, member: Reader): Promise<number>
  leave(reader: Reader): Promise<unknown>
  erase(account: Reader['person'], through?: Platform['db']): Promise<unknown>
  queued(id: Grant['id'], jobs: ReadonlyArray<() => Promise<unknown>>): Promise<unknown[]>
  count(table: string): Promise<number | undefined>
}

export async function connections(t: TestContext, later: readonly Module[] = []): Promise<Connections> {
  const modules = [...MODULES, ...later]
  const platform = await testPlatform({ mcp: { mode: 'on', host: 'mcp.legan.test' } })
  const running: { release: () => void; done: Promise<unknown> }[] = []
  t.after(async () => {
    for (const { release } of running) release()
    await Promise.allSettled(running.map(({ done }) => done))
    await platform.close()
  })
  const { db } = platform
  await migrate(db, modules)
  const app = createApp(modules, platform)
  const start = (mcp: Partial<Config['mcp']> = {}) => {
    const handles = startModules(MODULES, { ...platform, config: { ...platform.config, mcp: { ...platform.config.mcp, ...mcp } } })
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
  const asked = async (reader: Reader) => {
    const verifier = randomBytes(32).toString('base64url')
    const ask = await store.ask({ clientId: 'app-one', agent: 'Stand-in', redirectUri: CALLBACK, resource: ADDRESS, level: 'act', state: null }, createHash('sha256').update(verifier).digest('base64url'))
    await store.openAsk(ask, reader)
    return { ask, verifier }
  }
  const allow = async (reader: Reader, choice: Choice = EVERYWHERE) => {
    const { ask, verifier } = await asked(reader)
    const answer = await store.answerAsk(ask, reader, choice)
    assert.ok(answer && typeof answer === 'object' && answer.code)
    return { code: answer.code, verifier, clientId: 'app-one', redirectUri: CALLBACK }
  }
  const connect = async (reader: Reader, choice: Choice = EVERYWHERE) => {
    const issued = await store.exchange(await allow(reader, choice), ADDRESS)
    assert.ok(issued)
    const grant = await store.byAccess(issued.access, ADDRESS)
    assert.ok(grant)
    return { ...issued, id: grant.id }
  }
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
  const page = async (by: Reader, method: string, path: string, body?: object) =>
    (await app.request(`/api${path}`, { method, headers: { ...signedIn.get(by.person), 'x-legan-workspace': by.workspace }, ...(body && { body: JSON.stringify(body) }) })).status
  const remove = async (by: Reader, { workspace: place, person: who }: Reader) => page({ workspace: place, person: by.person }, 'DELETE', `/members/${who}`)
  const leave = (reader: Reader) => membersFor(db, reader.workspace).leave(reader.person)
  const erase = (account: Reader['person'], through: Platform['db'] = db) => eraseAccount({ ...platform, db: through }, own.handles, account, { settleMs: 0, stopMs: 0 })
  const queued = (id: Grant['id'], jobs: ReadonlyArray<() => Promise<unknown>>) =>
    inThisOrder(platform, tx => tx.query('select id from grants_grants where id = $1 for update', [id]), jobs)
  const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]?.n
  return { platform, clock: platform.clock, db, store, storeOn, start, grants: own.grants, person, join, asked, allow, connect, hold, write, page, remove, leave, erase, queued, count }
}
