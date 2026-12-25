import { after, test } from 'node:test'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import type { Module } from '../../platform/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { factory } from '../factory/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { needs } from './index.ts'
let h: any
const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start(_p, use) { h = { runs: use(runs), m: use(machines) }; h.m.workSwitch(async () => null); return {} } }
const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, factory, needs, probe])
after(() => platform.close())
const who = await testSignIn(app, platform)
const half = 'a'.repeat(58) + '\ud83d…'
const post = async (muts: any[]) => { const r = await app.request('/api/sync/mutations', { method: 'POST', headers: { ...who.headers, 'content-type': 'application/json' }, body: JSON.stringify({ mutations: muts.map(m => ({ mutationId: 'm' + Math.random().toString(36).slice(2), op: 'put', ...m })) }) }); return [r.status, (await r.text()).slice(0, 160)] }
const start = async (id: string, extra: object) => { try { const r = await h.runs.start(who.accountId, { sessionId: id, agent: 'claude', title: 'T', message: 'M', ...extra }); return 'ok ' + r.id } catch (e: any) { return `${e.status ?? ''} ${e.code} ${e.message} ${e.detail ?? ''}`.slice(0, 200) } }
test('probe', async () => {
  console.log('control issue', await post([{ collection: 'issues', id: 'A-8', data: { title: 'fine', status: 'todo' } }]))
  console.log('issue half', await post([{ collection: 'issues', id: 'A-7', data: { title: half, status: 'todo' } }]))
  console.log('issue NUL', await post([{ collection: 'issues', id: 'A-9', data: { title: 'a\u0000b', status: 'todo' } }]))
  console.log('control run', await start('ses-0', {}))
  console.log('run title half', await start('ses-1', { title: half }))
  console.log('run message half', await start('ses-2', { message: half }))
  console.log('run message NUL', await start('ses-3', { message: 'a\u0000b' }))
})
