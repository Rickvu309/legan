import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunnerCommand } from '../machines/index.ts'
import { setPollHold } from '../machines/index.ts'
import { meetAtWrite, untilWaiting } from '../../platform/testing/index.ts'
import { SAYS_INSIDE } from '../runs/testing/turns.ts'
import { open, TAKING } from './testing/messagesNow.ts'

const REPLACED = { commands: [], replaced: true }
const BEGINS = / c where id = \$1 and revoked_at is null for share/

type Answer = { commands: RunnerCommand[]; replaced?: true }

async function computer() {
  const s = await open()
  setPollHold(s.platform, 20_000)
  let number = 0
  const asks = async (running: readonly string[], sender: object | null = { process: 'first', number: ++number }): Promise<Answer> => {
    const res = await s.app.request('/api/runner/poll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ agents: TAKING, running, stopping: [], accounts: [], version: '99.0.0', commands: true, closes: true, ...(sender && { sender }) }) })
    assert.equal(res.status, 200)
    return await res.json() as Answer
  }
  return { ...s, asks }
}
type Computer = Awaited<ReturnType<typeof computer>>

const named = ({ commands }: Answer) => commands.map(command => (command.type === 'say' ? `say ${command.text}` : command.type === 'run' ? `run ${command.run.prompt.split('\n').at(-1)}` : command.type))
const opened = () => sleep(150)
const soon = (answer: Promise<Answer>) => Promise.race([answer, sleep(1500).then(() => 'still open' as const)])

async function looks(s: Computer) {
  assert.equal((await s.app.request(`/api/machines/${s.desk.machineId}/look`, { method: 'POST', headers: s.person.headers })).ok, true)
}

const WORK: Record<string, { idle?: true; begins: (s: Computer, run: string) => Promise<unknown>; gives: string }> = {
  'a message': { begins: s => s.writes('One'), gives: 'say One' },
  'a stop': { begins: (s, run) => s.runs.stop(s.me, run as never), gives: 'stop' },
  'a look': { begins: looks, gives: 'look' },
  'a new run': { idle: true, begins: s => s.send('New work'), gives: 'run New work' },
}

for (const [what, { idle, begins, gives }] of Object.entries(WORK)) test(`${what} goes to the newest request of a computer, and the older ones end at once with nothing`, async () => {
  for (let round = 0; round < 2; round++) {
    const s = await computer()
    const running = idle ? [] : [(await s.begin()).id]
    const older: Promise<Answer>[] = []
    for (let i = 0; i < 3; i++) {
      older.push(s.asks(running))
      await opened()
    }
    const newest = s.asks(running)
    assert.deepEqual(await Promise.all(older.map(soon)), older.map(() => REPLACED))
    await opened()
    await begins(s, running[0]!)
    const answer = await soon(newest)
    assert.ok(answer !== 'still open')
    assert.deepEqual(named(answer), [gives])
  }
})

test('a request that arrives after a newer one of the same runner gets nothing, and the newer one stays open', async () => {
  const s = await computer()
  const { id } = await s.begin()
  const newest = s.asks([id], { process: 'first', number: 8 })
  await opened()
  assert.deepEqual(await soon(s.asks([id], { process: 'first', number: 7 })), REPLACED)
  await s.writes('One')
  const answer = await soon(newest)
  assert.ok(answer !== 'still open')
  assert.deepEqual(named(answer), ['say One'])
  await s.writes('Two')
  assert.deepEqual(await soon(s.asks([id], { process: 'first', number: 7 })), REPLACED)
  assert.deepEqual(named(await s.asks([id], { process: 'first', number: 9 })), ['say Two'])
})

test('a request that says nothing about its order, or comes from another start of the runner, ends no other', async () => {
  const s = await computer()
  const { id } = await s.begin()
  const all = [s.asks([id], { process: 'first', number: 5 })]
  for (const sender of [null, {}, { process: 'x'.repeat(65), number: 9 }, { process: 'first', number: 0 }, { process: 'second', number: 1 }]) {
    await opened()
    all.push(s.asks([id], sender))
  }
  await opened()
  assert.deepEqual(await Promise.all(all.map(one => Promise.race([one, sleep(50).then(() => 'open')]))), all.map(() => 'open'))
  await looks(s)
  for (const answer of await Promise.all(all)) assert.deepEqual(named(answer), ['look'])
})

test('a message that was about to go into an older request goes into the newer one, without a wait', async () => {
  const s = await computer()
  const { id } = await s.begin()
  await s.writes('One')
  const [older, newer] = await meetAtWrite(s, SAYS_INSIDE, () => s.asks([id]), () => s.asks([id]))
  assert.deepEqual([older, named(newer)], [REPLACED, ['say One']])
})

for (const [what, holds, begins, gives] of [
  ['a new run', /where id = any\(\$1\) and state = 'queued' order by turn is null[^]*for update skip locked/, async s => { await s.send('New work'); return [] }, 'run New work'],
  ['a stop', /stop_sent_at is null or stop_sent_at/, async s => { const { id } = await s.begin(); await s.runs.stop(s.me, id); return [id] }, 'stop'],
] satisfies [string, RegExp, (s: Computer) => Promise<string[]>, string][]) test(`${what} that was about to go into an older request goes into the newer one, also when that one had already looked`, async () => {
  const s = await computer()
  const running = await begins(s)
  const { db } = s.platform
  const { tx } = db
  const [starts, held, ends] = [Promise.withResolvers<void>(), Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let newer: Promise<Answer> | undefined
  db.tx = async <R>(...[work, ...more]: Parameters<typeof tx<R>>) => {
    let who: 'older' | 'newer' | null = null
    return tx<R>(async q => {
      const query = q.query.bind(q)
      q.query = (async (sql: string, values?: unknown[]) => {
        if (BEGINS.test(String(sql))) {
          who = newer ? 'newer' : 'older'
          newer ??= s.asks(running)
          if (who === 'newer') starts.resolve()
          await (who === 'newer' ? held : starts).promise
        }
        const result = await query(sql, values)
        if (who === 'older' && holds.test(String(sql))) {
          held.resolve()
          await Promise.race([ends.promise, untilWaiting(s.platform, 1)])
        }
        return result
      }) as typeof q.query
      return work(q)
    }, ...more).finally(() => { if (who === 'newer') ends.resolve() })
  }
  try {
    assert.deepEqual(await s.asks(running), REPLACED)
    const answer = await soon(newer!)
    assert.ok(answer !== 'still open')
    assert.deepEqual(named(answer), [gives])
  } finally {
    db.tx = tx
  }
})
