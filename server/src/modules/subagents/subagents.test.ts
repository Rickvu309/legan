import { fixtureMember, membersFor } from '../identity/testing/members.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { newId, startModules, type Module } from '../../platform/index.ts'
import { countAccount, NO_MIGRATIONS, testApp, testPlatform } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { factory } from '../factory/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines, type MachinesHandle } from '../machines/index.ts'
import { runs, type RunsHandle } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { subagents } from './index.ts'
import { createStore } from './store.ts'

const named = newId('acct')
const platforms = await Promise.all((['off', 'list', 'on'] as const).map(mode => testPlatform({ router: true, subagents: { mode, accounts: new Set([named]) } })))
after(() => Promise.all(platforms.map(platform => platform.close())))

test('the module is on for nobody, for the named workspaces, or for everybody', () => {
  const other = newId('acct')
  assert.deepEqual(platforms.map(platform => [named, other].map(createStore(platform).on)), [[false, false], [true, false], [true, true]])
})

test('it is on for nobody while the server doesn’t choose the AI of each run by itself', async t => {
  const platform = await testPlatform({ router: false, subagents: { mode: 'on' } })
  t.after(() => platform.close())
  assert.equal(createStore(platform).on(named), false)
})

for (const [mode, accounts, finds] of [['off', ['me'], false], ['list', [], false], ['list', ['me'], true], ['on', [], true]] as const) {
  test(`with the switch on ${mode}${accounts.length ? ' and this workspace in the list' : ''}, the search ${finds ? 'keeps and finds the words' : 'writes, fills in and finds nothing'}`, async t => {
    const [me, person] = [newId('acct'), newId('acct')]
    let handles: { runs: RunsHandle; machines: MachinesHandle } | undefined
    const jobs: Array<() => unknown> = []
    const probe: Module = {
      name: 'probe',
      migrations: NO_MIGRATIONS,
      start(_platform, use) {
        handles = { runs: use(runs), machines: use(machines) }
        return {}
      },
    }
    const modules = [identity, workspace, files, machines, runs, decks, documents, factory, subagents]
    const { app, platform } = await testApp([...modules, probe], { subagents: { mode, accounts: new Set(accounts.length ? [me] : [named]) }, every: (_ms, job) => void jobs.push(job) })
    const own = await testPlatform({ database: platform.database, start: platform.clock.now(), every: () => {} })
    t.after(() => Promise.all([platform.close(), own.close()]))
    const kept = startModules(modules, own)
    assert.ok(handles)
    await membersFor(platform.db, me).allowSeveral()
    await fixtureMember(platform.db, me, person)
    const { code } = await handles.machines.createPairingCode(me, person)
    assert.equal((await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Laptop', os: 'Ubuntu 24.04' }) })).status, 200)
    const count = async () => (await countAccount(own, kept, person)).rows
    const before = await count()
    await handles.runs.start(me, { sessionId: 'ses-1', message: 'Prices of March', startedBy: person })
    const look = async () => {
      const current = await count()
      const tables = new Set([...Object.keys(before), ...Object.keys(current)])
      const changed = [...tables].map(table => (current[table] ?? 0) - (before[table] ?? 0)).filter(Boolean)
      return [changed, (await handles!.runs.search.look({ workspace: me, person }, 'prices', null, 10)).length]
    }
    assert.deepEqual(await look(), finds ? [[2], 1] : [[], 0])
    await Promise.all(jobs.map(job => job()))
    assert.deepEqual(await look(), finds ? [[2], 1] : [[], 0])
  })
}
