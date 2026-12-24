import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { ProjectHistory } from '../../../../shared/index.ts'
import { createApp, migrate, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from './index.ts'

const platform = await testPlatform()
after(() => platform.close())
await migrate(platform.db, [identity, workspace])
platform.clock.set(new Date('2027-01-01T00:00:00Z'))
let ws!: WorkspaceHandle
const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start: (_platform, use) => { ws = use(workspace); return {} } }
const app = createApp([identity, workspace, probe], platform)

type Account = Awaited<ReturnType<typeof testSignIn>>
let n = 0

async function change(account: Account, at: string, id: string, op: 'put' | 'patch' | 'delete', data?: Record<string, unknown>, collection = 'issues') {
  platform.clock.set(new Date(at))
  const [result] = await ws.mutate<string>(account.accountId, 'browser', [{ mutationId: `m-${++n}`, collection, id, op, ...(data && { data }) }])
  assert.equal(result?.status, 'applied')
}

async function history(account: Account, zone = 'UTC'): Promise<ProjectHistory> {
  const res = await app.request('/api/sync/project-history?zone=' + encodeURIComponent(zone), { headers: account.headers })
  assert.equal(res.status, 200, await res.clone().text())
  return ((await res.json()) as { projects: ProjectHistory }).projects
}

test('an issue whose status changes on three days gives those three days and their counts', async () => {
  const a = await testSignIn(app, platform)
  await change(a, '2027-01-04T09:00:00Z', 'i-1', 'put', { title: 'Alert', project: 'p', status: 'todo' })
  await change(a, '2027-01-06T09:00:00Z', 'i-1', 'patch', { title: 'Client alert' })
  await change(a, '2027-01-07T09:00:00Z', 'i-1', 'patch', { status: 'in-progress' })
  await change(a, '2027-01-11T09:00:00Z', 'i-1', 'patch', { status: 'done' })
  assert.deepEqual(await history(a), {
    p: [
      { day: '2027-01-04', done: 0, active: 0, todo: 1 },
      { day: '2027-01-07', done: 0, active: 1, todo: 0 },
      { day: '2027-01-11', done: 1, active: 0, todo: 0 },
    ],
  })
})

test('issues that move, are canceled, deleted, brought back, or start done count as they stood at the end of each day', async () => {
  const a = await testSignIn(app, platform)
  await change(a, '2027-01-04T09:00:00Z', 'moves', 'put', { project: 'p', status: 'in-review' })
  await change(a, '2027-01-04T09:01:00Z', 'goes', 'put', { project: 'p', status: 'backlog' })
  await change(a, '2027-01-04T09:02:00Z', 'made-done', 'put', { project: 'p', status: 'done', parent: 'moves' })
  await change(a, '2027-01-04T09:03:00Z', 'loose', 'put', { project: null, status: 'todo' })
  await change(a, '2027-01-05T09:00:00Z', 'moves', 'patch', { project: 'q' })
  await change(a, '2027-01-06T09:00:00Z', 'goes', 'delete')
  await change(a, '2027-01-07T09:00:00Z', 'made-done', 'patch', { status: 'canceled', declined: {} })
  await change(a, '2027-01-08T09:00:00Z', 'goes', 'put', { project: 'p', status: 'triage' })
  await change(a, '2027-01-09T09:00:00Z', 'goes', 'patch', { status: 'in-progress' })
  await change(a, '2027-01-09T09:01:00Z', 'goes', 'patch', { status: 'todo' })
  assert.deepEqual(await history(a), {
    p: [
      { day: '2027-01-04', done: 1, active: 1, todo: 1 },
      { day: '2027-01-05', done: 1, active: 0, todo: 1 },
      { day: '2027-01-06', done: 1, active: 0, todo: 0 },
      { day: '2027-01-07', done: 0, active: 0, todo: 0 },
      { day: '2027-01-08', done: 0, active: 0, todo: 1 },
    ],
    q: [{ day: '2027-01-05', done: 0, active: 1, todo: 0 }],
  })
})

test('the last day holds the counts the project page works out, for every status', async () => {
  const a = await testSignIn(app, platform)
  for (const [i, status] of ['triage', 'backlog', 'todo', 'in-progress', 'in-review', 'done', 'canceled', 'a status of tomorrow'].entries()) {
    await change(a, `2027-01-04T09:0${i}:00Z`, `i-${i}`, 'put', { project: 'p', status })
  }
  assert.deepEqual(await history(a), { p: [{ day: '2027-01-04', done: 1, active: 2, todo: 4 }] })
})

test('a day is a day in the person’s time zone', async () => {
  const a = await testSignIn(app, platform)
  await change(a, '2027-01-04T16:59:59Z', 'i', 'put', { project: 'p', status: 'todo' })
  await change(a, '2027-01-04T17:00:00Z', 'i', 'patch', { status: 'done' })
  const days = async (zone: string) => (await history(a, zone))['p']?.map(point => point.day)
  assert.deepEqual(await days('UTC'), ['2027-01-04'])
  for (const zone of ['Asia/Ho_Chi_Minh', 'Asia/Saigon', 'Etc/GMT-7']) assert.deepEqual(await days(zone), ['2027-01-04', '2027-01-05'], zone)
  for (const query of ['', '?zone=', '?zone=Nowhere/City']) {
    const res = await app.request('/api/sync/project-history' + query, { headers: a.headers })
    assert.equal(res.status, 400, query)
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'invalid_time_zone')
  }
})

test('the history needs a session and shows one account only its own issues', async () => {
  assert.equal((await app.request('/api/sync/project-history?zone=UTC')).status, 401)
  const [a, b] = [await testSignIn(app, platform), await testSignIn(app, platform)]
  await change(a, '2027-01-04T09:00:00Z', 'i', 'put', { project: 'p', status: 'todo' })
  await change(a, '2027-01-04T09:00:00Z', 'x', 'put', { project: 'p', status: 'done' }, 'sessions')
  assert.deepEqual(await history(b), {})
  assert.deepEqual(await history(a), { p: [{ day: '2027-01-04', done: 0, active: 0, todo: 1 }] })
})
