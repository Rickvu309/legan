import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { fixedClock } from '../../platform/testing/index.ts'
import { createLimits, createTurns } from './limits.ts'

test('a person has 600 calls in five minutes over all connections, and one busy connection takes only its own 300 of them', () => {
  const clock = fixedClock()
  const limit = createLimits({ clock })
  const [person, other] = [newId('acct'), newId('acct')]
  const [one, two, three] = [newId('grant'), newId('grant'), newId('grant')]
  const calls = (id: typeof one, who: typeof person, count: number) => Array.from({ length: count }, () => limit({ id, person: who })).filter(wait => wait === 0).length
  assert.equal(calls(one, person, 1000), 300)
  assert.equal(calls(two, person, 299), 299)
  clock.advance(100_500)
  assert.deepEqual([limit({ id: three, person }), limit({ id: three, person })], [0, 200])
  assert.equal(calls(newId('grant'), other, 300), 300)
  clock.advance(199_500)
  assert.equal(limit({ id: three, person }), 0)
})

type Ask = { id: ReturnType<typeof newId<'grant'>>; person: ReturnType<typeof newId<'acct'>>; writes: boolean }

const settled = () => new Promise(resolve => setImmediate(resolve))

test('a connection runs two changes and six reads at once, a person eight calls over all connections, and the next in line starts when one ends', async () => {
  const enter = createTurns()
  const { signal } = new AbortController()
  const [person, other] = [newId('acct'), newId('acct')]
  const [one, two] = [newId('grant'), newId('grant')]
  const started: { ask: Ask; leave: () => void }[] = []
  const ask = (id: Ask['id'], writes: boolean, who = person, count = 10) => {
    const all = { id, person: who, writes }
    for (let n = 0; n < count; n++) {
      void enter(all, signal).then(leave => {
        if (leave) started.push({ ask: all, leave })
        return leave
      })
    }
  }
  const now = (id: Ask['id'], writes: boolean) => started.filter(({ ask: said }) => said.id === id && said.writes === writes).length
  ask(one, true, person, 3)
  await settled()
  assert.equal(now(one, true), 2)
  ask(one, false, person, 7)
  await settled()
  assert.deepEqual([now(one, true), now(one, false)], [2, 6])
  ask(two, false, person, 1)
  ask(newId('grant'), true, other, 1)
  await settled()
  assert.deepEqual([now(two, false), started.length], [0, 9])
  started.find(({ ask: said }) => said.id === one && !said.writes)?.leave()
  await settled()
  assert.deepEqual([now(one, false), now(two, false)], [7, 0])
  started.find(({ ask: said }) => said.id === one && said.writes)?.leave()
  await settled()
  assert.deepEqual([now(one, true), now(two, false)], [3, 0])
  started.findLast(({ ask: said }) => said.id === one && !said.writes)?.leave()
  await settled()
  assert.equal(now(two, false), 1)
})

test('a call waits three seconds for its turn and no longer, and one whose caller goes away leaves the line', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const enter = createTurns()
  const { signal } = new AbortController()
  const asked: Ask = { id: newId('grant'), person: newId('acct'), writes: true }
  const [first] = [await enter(asked, signal), await enter(asked, signal)]
  assert.ok(first)
  const gone = new AbortController()
  const [late, left] = [enter(asked, signal), enter(asked, gone.signal)]
  let answered = false
  void late.then(leave => {
    answered = true
    return leave
  })
  gone.abort()
  assert.equal(await left, null)
  assert.equal(await enter(asked, gone.signal), null)
  t.mock.timers.tick(2999)
  await settled()
  assert.equal(answered, false)
  t.mock.timers.tick(1)
  assert.equal(await late, null)
  first()
  assert.ok(await enter(asked, signal), 'nobody who gave up holds a place')
})
