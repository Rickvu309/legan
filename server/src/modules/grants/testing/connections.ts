import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import type { TestContext } from 'node:test'
import { createApp, migrate, startModules, type Config, type Module, type Platform } from '../../../platform/index.ts'
import { eraseAccount, inThisOrder, testPlatform } from '../../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle } from '../../identity/index.ts'
import { membersFor } from '../../identity/testing/members.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { seenOf } from '../choice.ts'
import { grants, type Grant, type GrantsHandle } from '../index.ts'
import { createStore, type Choice, type Reader } from '../store.ts'

export const ADDRESS = 'https://mcp.legan.test/mcp'
export const EVERYWHERE: Choice = { level: 'act', projects: 'all', repositories: 'all' }

const PLACES = { projects: [{ id: 'portal', name: 'Portal' }, { id: 'mobile', name: 'Mobile' }], repositories: ['portal', 'mobile'] }
const MODULES: readonly Module[] = [identity, workspace, grants]
export const CALLBACK = 'http://127.0.0.1:8123/callback'

export async function connections(t: TestContext) {
  const platform = await testPlatform({ mcp: { mode: 'on', host: 'mcp.legan.test' } })
  const running: { release: () => void; done: Promise<unknown> }[] = []
  t.after(async () => {
    for (const { release } of running) release()
    await Promise.allSettled(running.map(({ done }) => done))
    await platform.close()
  })
  const { db } = platform
  await migrate(db, MODULES)
  const app = createApp(MODULES, platform)
  const start = (mcp: Partial<Config['mcp']> = {}) => {
    const handles = startModules(MODULES, { ...platform, config: { ...platform.config, mcp: { ...platform.config.mcp, ...mcp } } })
    return { handles, grants: handles.at(-1) as GrantsHandle }
  }
  const own = start()
  const anyMember = { ...(own.handles[0] as IdentityHandle), membershipIn: async () => ({ role: 'Member' as const, sole: false, rightsRevision: '0' }) }
  const storeOn = (through: Platform['db']) => createStore({ ...platform, db: through }, anyMember)
  const store = storeOn(db)

  const signedIn = new Map<Reader['person'], Record<string, string>>()
  const person = async (name = 'Studio'): Promise<Reader> => {
    const { accountId, headers } = await testSignIn(app, platform)
    signedIn.set(accountId, headers)
    assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name }) })).status, 201)
    return { workspace: accountId, person: accountId }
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
  const page = async ({ workspace: named, person: who }: Reader, method: string, path = '', body?: unknown) => {
    const res = await app.request(`/api/grants${path}`, { method, headers: { ...signedIn.get(who), 'x-legan-workspace': named }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : null }
  }
  const put = async ({ workspace: to }: Reader, collection: string, id: string, data: Record<string, unknown>) => {
    const [result] = await (own.handles[1] as WorkspaceHandle).mutate(to, 'browser', [{ mutationId: `put-${collection}-${id}`, collection, id, op: 'put', data }])
    assert.equal(result?.status, 'applied', collection)
  }
  const change = (reader: Reader, id: Grant['id'], was: Choice, choice: Choice) =>
    own.grants.change(reader, id, choice, { seen: seenOf(was), places: PLACES })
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
  const leave = (reader: Reader) => membersFor(db, reader.workspace).leave(reader.person)
  const erase = (account: Reader['person'], through: Platform['db'] = db) => eraseAccount({ ...platform, db: through }, own.handles, account, { settleMs: 0, stopMs: 0 })
  const queued = (id: Grant['id'], jobs: ReadonlyArray<() => Promise<unknown>>) =>
    inThisOrder(platform, tx => tx.query('select id from grants_grants where id = $1 for update', [id]), jobs)
  const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]?.n
  return { platform, clock: platform.clock, db, store, storeOn, start, grants: own.grants, person, page, put, asked, allow, connect, change, hold, write, leave, erase, queued, count }
}
