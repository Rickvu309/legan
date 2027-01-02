import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createNewestPoll } from './newestPoll.ts'
import { pollBody } from './poll.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { newId, type MachineId, type Module } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, setPollHold, type MachinesHandle } from './index.ts'

const DESK = 'mach_desk' as MachineId
const LAPTOP = 'mach_laptop' as MachineId
const senderOf = (sender: unknown) => pollBody(false).parse({ agents: [], running: [], sender }).sender

test('a request ends the earlier ones of its computer and its process, and no other', () => {
  const polls = createNewestPoll()
  const begin = (machine: MachineId, process: string, number: number) => polls.begin(machine, { process, number })
  const [one, other, laptop] = [begin(DESK, 'a', 1)!, begin(DESK, 'b', 1)!, begin(LAPTOP, 'a', 1)!]
  const two = begin(DESK, 'a', 2)!
  const again = begin(DESK, 'a', 2)!
  assert.deepEqual([one, two, again, other, laptop].map(({ replaced }) => replaced.aborted), [true, true, false, false, false])
  assert.equal(begin(DESK, 'a', 1), null)
  assert.equal(again.replaced.aborted, false)
})

test('a computer is forgotten a minute after its last request ended, and not while one is open', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const polls = createNewestPoll()
  const one = polls.begin(DESK, { process: 'a', number: 1 })!
  const two = polls.begin(DESK, { process: 'a', number: 2 })!
  one.end()
  t.mock.timers.tick(120_000)
  assert.equal(polls.size(), 1)
  two.end()
  two.end()
  t.mock.timers.tick(59_000)
  const three = polls.begin(DESK, { process: 'a', number: 3 })!
  t.mock.timers.tick(59_000)
  assert.equal(polls.begin(DESK, { process: 'a', number: 1 }), null)
  three.end()
  t.mock.timers.tick(60_000)
  assert.equal(polls.size(), 0)
})

test('a computer that names many processes is remembered for the last four', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const polls = createNewestPoll()
  const all = Array.from({ length: 50 }, (_, i) => polls.begin(DESK, { process: `p${i}`, number: 1 })!)
  assert.equal(polls.size(), 4)
  assert.ok(all.every(({ replaced }) => !replaced.aborted))
  for (const one of all) one.end()
  t.mock.timers.tick(60_000)
  assert.equal(polls.size(), 0)
})

test('only a short mark and a whole number from one say the order of a request', () => {
  const fine = { process: 'f'.repeat(64), number: 1 }
  assert.deepEqual(senderOf({ ...fine, more: 'x' }), fine)
  for (const sender of [undefined, null, 'x', {}, { process: 'a' }, { ...fine, process: 'f'.repeat(65) }, { ...fine, process: 'a b' }, ...[0, -1, 1.5, 2 ** 53, '1'].map(number => ({ ...fine, number }))]) assert.equal(senderOf(sender), undefined)
})

for (const [what, name] of [['the server can’t listen', 'listen'], ['the computer can’t be saved', 'tx']] as const) test(`requests that fail because ${what} leave nothing behind`, async t => {
  let handle: MachinesHandle | undefined
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start: (_platform, use) => { handle = use(machines); return {} } }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  setPollHold(platform, 50)
  const post = (path: string, body: object, token?: string) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const { code } = await handle!.createPairingCode(newId('acct'))
  const { token } = await (await post('/api/runner/pair', { code, name: 'Desk', os: 'Ubuntu 24.04' })).json() as { token: string }
  const polls = (number: number) => post('/api/runner/poll', { agents: [], running: [], sender: { process: 'a', number } }, token)
  const { setTimeout: real } = globalThis
  const forgets: Array<() => void> = []
  t.mock.method(globalThis, 'setTimeout', (act: () => void, ms?: number) => {
    if (ms === 60_000 && /newestPoll/.test(new Error().stack ?? '')) forgets.push(act)
    return real(act, ms)
  })
  const away = t.mock.method(platform.db, name, () => { throw new Error('The database is away.') })
  for (const number of [5, 6, 7]) assert.equal((await polls(number)).status, 500)
  assert.ok(away.mock.callCount() >= 1)
  away.mock.restore()
  assert.deepEqual(await (await polls(1)).json(), { commands: [], replaced: true })
  assert.ok(forgets.length > 0)
  forgets.at(-1)!()
  assert.deepEqual(await (await polls(1)).json(), { commands: [] })
})
